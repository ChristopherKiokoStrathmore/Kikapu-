"""The developer's System screen: health, alerts, live sessions, phone blocking, exports and backup.

Every endpoint here is for the developer role only (docs/decisions.md D65). Reads change nothing; each control
(end a session, block or unblock a phone, unlock editing, export, backup) writes an audit row. No secret ever
leaves this module: PIN hashes, token hashes and settings secrets are left out of every response.
"""

import csv
import io
import statistics
import time
from datetime import timedelta
from typing import Any

from django.apps import apps
from django.conf import settings
from django.core import serializers
from django.db import connection, transaction
from django.db.migrations.executor import MigrationExecutor
from django.db.models import Count
from django.http import HttpResponse
from rest_framework.request import Request
from rest_framework.response import Response

from .audit import audit
from .models import AuditLog
from .permissions import DEVELOPER
from .refs import missing, parse_uuid, require_reason
from .timeutil import iso, now
from .views import KikapuView

STALE_AFTER = timedelta(minutes=2)
EDIT_WINDOW = timedelta(minutes=15)
# Fields never exported in the backup: secrets, and hashes that would let someone attack a PIN or token offline.
SECRET_FIELDS = {"pin_hash", "token_hash", "password", "key_secret"}
SKIP_MODELS = {"accounts.devicesession"}


def _level(problem: bool, warning: bool = False) -> str:
    return "problem" if problem else "warning" if warning else "ok"


def status(event, home=None) -> dict[str, Any]:
    """Counts come from `event` (the practice twin in practice mode); staff and phones from the real event."""
    home = home or event
    from apps.accounts.models import Device, Staff
    from apps.guests.models import Guest
    from apps.handout.models import Conflict, Handout
    from apps.registry.models import Flag, Household, Person

    moment = now()
    started = time.perf_counter()
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
        database_ok = True
    except Exception:
        database_ok = False
    latency_ms = round((time.perf_counter() - started) * 1000, 1)

    executor = MigrationExecutor(connection)
    pending = [
        f"{m.app_label}.{m.name}" for m, _ in executor.migration_plan(executor.loader.graph.leaf_nodes())
    ]

    devices = Device.objects.filter(event=home, install_id__isnull=False, revoked=False)
    stale = [
        {"id": str(d.id), "label": d.label, "last_sync_at": iso(d.last_sync_at)}
        for d in devices
        if d.last_sync_at is None or moment - d.last_sync_at > STALE_AFTER
    ]
    conflicts_hour = Conflict.objects.filter(event=event, created_at__gte=moment - timedelta(hours=1)).count()
    locked = [
        {"id": str(s.pk), "name": s.display_name, "locked_until": iso(s.locked_until)}
        for s in Staff.objects.filter(event=home, locked_until__gt=moment)
    ]
    counts = {
        "households": Household.objects.filter(event=event, merged_into__isnull=True, size__gt=0).count(),
        "people": Person.objects.filter(event=event).count(),
        "handouts": Handout.objects.filter(event=event, voided_at__isnull=True).count(),
        "guests": Guest.objects.filter(event=event).count(),
        "open_flags": Flag.objects.filter(event=event, status="open").count(),
        "open_conflicts": Conflict.objects.filter(event=event, status="open").count(),
    }
    checks = [
        {"key": "database", "level": _level(not database_ok, latency_ms > 250), "value": latency_ms},
        {"key": "migrations", "level": _level(bool(pending)), "value": len(pending)},
        {"key": "stale_devices", "level": _level(False, bool(stale)), "value": len(stale)},
        {
            "key": "conflicts_hour",
            "level": _level(conflicts_hour > 3, conflicts_hour > 0),
            "value": conflicts_hour,
        },
        {"key": "locked_staff", "level": _level(False, bool(locked)), "value": len(locked)},
        {
            "key": "sentry",
            "level": _level(False, not settings.SENTRY_DSN),
            "value": bool(settings.SENTRY_DSN),
        },
    ]
    return {
        "version": settings.API_VERSION,
        "server_time": iso(moment),
        "event": {"id": str(event.id), "name": event.name, "status": event.status, "date": str(event.date)},
        "database": {"ok": database_ok, "latency_ms": latency_ms},
        "unapplied_migrations": pending,
        "counts": counts,
        "stale_devices": stale,
        "conflicts_last_hour": conflicts_hour,
        "locked_staff": locked,
        "sentry_configured": bool(settings.SENTRY_DSN),
        "checks": checks,
    }


def alerts(event) -> list[dict[str, Any]]:
    """Second hand-over attempts in the last hour, and any phone handing over far faster than the others."""
    from apps.handout.models import Handout

    moment = now()
    found: list[dict[str, Any]] = []
    refused = AuditLog.objects.filter(
        event=event, action="handout.refused", at__gte=moment - timedelta(hours=1)
    ).select_related("device", "actor_staff")
    from apps.registry.models import Household

    refused = list(refused[:50])
    ids = [
        r.after.get("household_id")
        for r in refused
        if isinstance(r.after, dict) and r.after.get("household_id")
    ]
    names = dict(Household.objects.filter(id__in=ids).values_list("id", "display_name"))
    names = {str(k): v for k, v in names.items()}
    for row in refused:
        after = row.after if isinstance(row.after, dict) else {}
        found.append(
            {
                "kind": "second_attempt",
                "level": "warning",
                "at": iso(row.at),
                "device": row.device.label if row.device else None,
                "staff": row.actor_staff.display_name if row.actor_staff else None,
                "household": names.get(str(after.get("household_id"))),
            }
        )
    window = moment - timedelta(minutes=30)
    rates = list(
        Handout.objects.filter(
            event=event, voided_at__isnull=True, received_at__gte=window, device__isnull=False
        )
        .values("device__label")
        .annotate(n=Count("id"))
    )
    if len(rates) >= 2:
        median = statistics.median(r["n"] for r in rates)
        for r in rates:
            if r["n"] >= 10 and r["n"] >= 3 * max(median, 1):
                found.append(
                    {
                        "kind": "fast_phone",
                        "level": "warning",
                        "device": r["device__label"],
                        "count": r["n"],
                        "median": median,
                    }
                )
    return found


class SystemView(KikapuView):
    allowed_roles = (DEVELOPER,)


class StatusView(SystemView):
    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        return Response(
            {
                **status(ctx.event, ctx.people_event),
                "alerts": alerts(ctx.event),
                "edit_until": iso(ctx.staff.edit_unlocked_until),
            }
        )


class SessionsView(SystemView):
    """Who is signed in on which phone right now."""

    def get(self, request: Request) -> Response:
        from apps.accounts.models import DeviceSession

        ctx = self.ctx(request)
        moment = now()
        rows = (
            DeviceSession.objects.filter(
                staff__event=ctx.people_event, revoked_at__isnull=True, ends_at__gt=moment
            )
            .select_related("staff", "device")
            .order_by("device__label")
        )
        return Response(
            {
                "sessions": [
                    {
                        "id": s.id,
                        "staff": s.staff.display_name,
                        "role": s.staff.role,
                        "device": s.device.label,
                        "device_id": str(s.device.id),
                        "started_at": iso(s.started_at),
                        "last_sync_at": iso(s.device.last_sync_at),
                        "outbox_pending": s.device.outbox_pending,
                        "current": s.id == request.auth.id,
                    }
                    for s in rows
                ]
            }
        )


class EndSessionView(SystemView):
    @transaction.atomic
    def post(self, request: Request, session_id: int) -> Response:
        from apps.accounts.models import DeviceSession

        ctx = self.ctx(request)
        session = (
            DeviceSession.objects.select_for_update()
            .filter(id=session_id, staff__event=ctx.people_event)
            .first()
        )
        if session is None:
            raise missing(session_id, "session")
        if session.revoked_at is None:
            session.revoked_at = now()
            session.save(update_fields=["revoked_at", "updated_at"])
            audit(
                ctx.people_event,
                "session.end",
                table="device_session",
                record_id=session.id,
                staff=ctx.staff,
                device=ctx.device,
                after={"staff": session.staff.display_name, "device": session.device.label},
                reason=str(self.body(request).get("reason") or ""),
            )
        return Response({"ended": True})


class BlockDeviceView(SystemView):
    """Block: sessions end and the label cannot sign in until unblocked. Unblock keeps the same phone."""

    block = True

    @transaction.atomic
    def post(self, request: Request, device_id: str) -> Response:
        from apps.accounts.models import Device, DeviceSession

        ctx = self.ctx(request)
        reason = require_reason(self.body(request).get("reason"))
        device = (
            Device.objects.select_for_update()
            .filter(event=ctx.people_event, id=parse_uuid(device_id, "id"))
            .first()
        )
        if device is None:
            raise missing(device_id, "device")
        device.revoked = self.block
        device.save(update_fields=["revoked", "updated_at"])
        ended = 0
        if self.block:
            ended = DeviceSession.objects.filter(device=device, revoked_at__isnull=True).update(
                revoked_at=now()
            )
        audit(
            ctx.people_event,
            "device.block" if self.block else "device.unblock",
            table="device",
            record_id=device.id,
            staff=ctx.staff,
            device=ctx.device,
            after={"label": device.label, "sessions_ended": ended},
            reason=reason,
        )
        return Response({"id": str(device.id), "label": device.label, "blocked": device.revoked})


class UnblockDeviceView(BlockDeviceView):
    block = False


class EditUnlockView(SystemView):
    """Break-glass: the developer may change records for 15 minutes. The reason is logged and shown."""

    @transaction.atomic
    def post(self, request: Request) -> Response:
        ctx = self.ctx(request)
        body = self.body(request)
        staff = ctx.staff
        if body.get("lock"):
            staff.edit_unlocked_until = None
            action, reason = "developer.edit_lock", ""
        else:
            reason = require_reason(body.get("reason"))
            staff.edit_unlocked_until = now() + EDIT_WINDOW
            action = "developer.edit_unlock"
        staff.save(update_fields=["edit_unlocked_until", "updated_at"])
        audit(
            ctx.people_event,
            action,
            table="staff",
            record_id=staff.pk,
            staff=staff,
            device=ctx.device,
            after={"until": iso(staff.edit_unlocked_until)},
            reason=reason,
        )
        return Response({"edit_until": iso(staff.edit_unlocked_until)})


def _csv(name: str, header: list[str], rows: list[list[Any]]) -> HttpResponse:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    writer.writerows(rows)
    response = HttpResponse(buffer.getvalue(), content_type="text/csv; charset=utf-8")
    response["Content-Disposition"] = f'attachment; filename="{name}"'
    return response


class AuditCsvView(SystemView):
    def get(self, request: Request) -> HttpResponse:
        ctx = self.ctx(request)
        rows = (
            AuditLog.objects.filter(event=ctx.people_event)
            .select_related("actor_staff", "device")
            .order_by("id")
        )
        audit(
            ctx.people_event,
            "exports.audit",
            table="audit_log",
            record_id=ctx.people_event.id,
            staff=ctx.staff,
            device=ctx.device,
        )
        return _csv(
            "kikapu-audit.csv",
            ["id", "at", "action", "staff", "device", "table", "record_id", "reason", "before", "after"],
            [
                [
                    r.id,
                    iso(r.at),
                    r.action,
                    r.actor_staff.display_name if r.actor_staff else "",
                    r.device.label if r.device else "",
                    r.table,
                    r.record_id,
                    r.reason,
                    r.before if r.before is not None else "",
                    r.after if r.after is not None else "",
                ]
                for r in rows
            ],
        )


class HandoutsCsvView(SystemView):
    def get(self, request: Request) -> HttpResponse:
        from apps.handout.models import Handout

        ctx = self.ctx(request)
        rows = (
            Handout.objects.filter(event=ctx.people_event)
            .select_related("household", "device", "staff")
            .order_by("handed_at_device")
        )
        audit(
            ctx.people_event,
            "exports.handouts",
            table="handout",
            record_id=ctx.people_event.id,
            staff=ctx.staff,
            device=ctx.device,
        )
        return _csv(
            "kikapu-handovers.csv",
            [
                "id",
                "household",
                "slip",
                "basket",
                "device",
                "staff",
                "handed_at",
                "received_at",
                "voided_at",
                "source",
            ],
            [
                [
                    str(h.id),
                    h.household.display_name if h.household else "",
                    h.guest_slip_number or "",
                    h.basket_size,
                    h.device.label if h.device else "",
                    h.staff.display_name if h.staff else "",
                    iso(h.handed_at_device),
                    iso(h.received_at),
                    iso(h.voided_at),
                    h.source,
                ]
                for h in rows
            ],
        )


def backup(event) -> dict[str, Any]:
    """Every row of every model that belongs to the event, as plain data, without secrets."""
    out: dict[str, Any] = {
        "kikapu_backup": 1,
        "made_at": iso(now()),
        "event": serializers.serialize("python", [event])[0],
    }
    for model in apps.get_models():
        label = model._meta.label_lower
        if label in SKIP_MODELS or not label.startswith(
            ("accounts.", "core.", "registry.", "handout.", "guests.", "stock.", "sms.", "sync.")
        ):
            continue
        names = {f.name for f in model._meta.get_fields()}
        if "event" not in names or label == "core.event":
            continue
        rows = serializers.serialize("python", model.objects.filter(event=event))
        for row in rows:
            for secret in SECRET_FIELDS & set(row["fields"]):
                row["fields"].pop(secret)
        out[label] = rows
    return out


class BackupView(SystemView):
    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        data = backup(ctx.people_event)
        audit(
            ctx.people_event,
            "exports.backup",
            table="event",
            record_id=ctx.people_event.id,
            staff=ctx.staff,
            device=ctx.device,
        )
        response = Response(data)
        response["Content-Disposition"] = 'attachment; filename="kikapu-backup.json"'
        return response
