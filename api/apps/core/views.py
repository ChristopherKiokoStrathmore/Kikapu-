from typing import Any

from django.conf import settings
from django.db import connection
from rest_framework.request import Request
from rest_framework.response import Response
from rest_framework.views import APIView

from .context import Ctx
from .errors import ApiError
from .events import event_payload, set_phase, update_settings
from .models import AuditLog
from .permissions import ADMIN, ALL, DEVELOPER, AppVersionAllowed, HasRole, IsSignedIn, view_role
from .timeutil import iso, now


class KikapuView(APIView):
    """Signed in, app new enough, and the right role. Services check the role again."""

    permission_classes = [IsSignedIn, AppVersionAllowed, HasRole]
    allowed_roles: tuple[str, ...] = ALL

    def ctx(self, request: Request) -> Ctx:
        session = request.auth
        from .practice import data_event

        home = session.staff.event
        return Ctx(
            event=data_event(home), staff=session.staff, device=session.device, at=now(), home_event=home
        )

    def body(self, request: Request) -> dict[str, Any]:
        data = request.data
        if not isinstance(data, dict):
            raise ApiError("validation_error", "Send a JSON object.")
        return data


class HealthView(APIView):
    """GET /healthz: database ping and version. No sign-in."""

    public = True
    authentication_classes: list = []
    permission_classes: list = []

    def get(self, request: Request) -> Response:
        try:
            with connection.cursor() as cursor:
                cursor.execute("SELECT 1")
            database = "ok"
        except Exception:
            database = "down"
        status = 200 if database == "ok" else 503
        return Response(
            {
                "status": "ok" if status == 200 else "degraded",
                "database": database,
                "version": settings.API_VERSION,
            },
            status=status,
        )


class EventView(KikapuView):
    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        return Response({"event": event_payload(ctx.event, admin=view_role(ctx.staff) == ADMIN)})


class EventSettingsView(KikapuView):
    allowed_roles = (ADMIN,)

    def patch(self, request: Request) -> Response:
        return Response(update_settings(self.ctx(request), self.body(request)))


class EventPhaseView(KikapuView):
    allowed_roles = (ADMIN,)

    def post(self, request: Request) -> Response:
        return Response(set_phase(self.ctx(request), self.body(request)))


def as_uuid(raw: str | None):
    import uuid

    try:
        return uuid.UUID(str(raw)) if raw else None
    except ValueError:
        return None


def parse_when(raw: str | None):
    """An ISO date-time from a query string, or None. Bad input is ignored rather than refused."""
    from django.utils.dateparse import parse_datetime

    if not raw:
        return None
    try:
        return parse_datetime(raw)
    except ValueError:
        return None


class AuditLogView(KikapuView):
    """GET /audit?before=<id>&action=&staff=&device=&since=&until=: the newest 100 matching audit rows."""

    allowed_roles = (ADMIN,)

    def get(self, request: Request) -> Response:
        ctx = self.ctx(request)
        rows = (
            AuditLog.objects.filter(event=ctx.event).select_related("actor_staff", "device").order_by("-id")
        )
        before = request.query_params.get("before")
        if before and before.isdigit():
            rows = rows.filter(id__lt=int(before))
        params = request.query_params
        action = params.get("action")
        if action:
            rows = rows.filter(action__startswith=action)
        if str(params.get("staff") or "").isdigit():
            rows = rows.filter(actor_staff_id=int(params["staff"]))
        if as_uuid(params.get("device")):
            rows = rows.filter(device_id=as_uuid(params.get("device")))
        since, until = parse_when(params.get("since")), parse_when(params.get("until"))
        if since:
            rows = rows.filter(at__gte=since)
        if until:
            rows = rows.filter(at__lte=until)
        page = list(rows[:100])
        return Response(
            {
                "rows": [
                    {
                        "id": row.id,
                        "at": iso(row.at),
                        "action": row.action,
                        "table": row.table,
                        "record_id": row.record_id,
                        "staff": row.actor_staff.display_name if row.actor_staff else None,
                        "staff_code": row.actor_staff.staff_code if row.actor_staff else None,
                        "device": row.device.label if row.device else None,
                        "reason": row.reason,
                        "before": row.before,
                        "after": row.after,
                    }
                    for row in page
                ],
                "next_before": page[-1].id if len(page) == 100 else None,
            }
        )


class PracticeView(KikapuView):
    """POST /event/practice {"on": true|false}: switch every phone to practice data, or back to the real day."""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request) -> Response:
        from .practice import set_practice

        return Response(set_practice(self.ctx(request), bool(self.body(request).get("on"))))


class PracticeLoadView(KikapuView):
    """POST /practice/load {"households": 40, "guests": 20}: made-up families for training."""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request) -> Response:
        from .practice import load_families

        body = self.body(request)
        households = body.get("households", 40)
        guests = body.get("guests", 20)
        if not isinstance(households, int) or not isinstance(guests, int):
            raise ApiError("validation_error", "Send whole numbers.")
        return Response(
            load_families(self.ctx(request), households=households, guests=min(max(guests, 0), 200))
        )


class PracticeWipeView(KikapuView):
    """POST /practice/wipe {"reason": "..."}: delete practice data only. Logged on the real event."""

    allowed_roles = (ADMIN, DEVELOPER)

    def post(self, request: Request) -> Response:
        from .practice import wipe
        from .refs import require_reason

        return Response(wipe(self.ctx(request), require_reason(self.body(request).get("reason"))))
