"""PIN login, device claim, lockout and revocation (brief 7.1)."""

import re
import secrets
from datetime import timedelta
from typing import Any

from django.db import transaction
from django.db.models import Q

from apps.core.audit import audit
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.models import Event
from apps.core.permissions import ADMIN, require_role, view_role
from apps.core.refs import missing, parse_uuid, require_reason
from apps.core.timeutil import end_of_day, iso, local_date, now
from apps.registry.normalise import try_normalise_phone

from .authentication import hash_token
from .models import Device, DeviceSession, Staff

MAX_TRIES = 5
LOCK_MINUTES = 15


def staff_payload(staff: Staff) -> dict[str, Any]:
    return {
        "id": str(staff.pk),
        "code": staff.staff_code,
        "name": staff.display_name,
        "role": staff.role,
        "is_named_deacon": staff.is_named_deacon,
        "own_household_id": str(staff.own_household_id) if staff.own_household_id else None,
    }


def device_payload(device: Device) -> dict[str, Any]:
    return {"id": str(device.id), "label": device.label, "short_code": device.short_code}


def next_church_id_counter(device: Device) -> int:
    """The phone keeps its own counter; a spare phone that takes over a label starts after the last one used."""
    from apps.registry.models import Household

    prefix = f"{device.short_code}-"
    keys = Household.objects.filter(event=device.event, key__startswith=prefix).values_list("key", flat=True)
    highest = 0
    for key in keys:
        match = re.fullmatch(rf"{re.escape(prefix)}(\d+)", key)
        if match:
            highest = max(highest, int(match.group(1)))
    return highest + 1


def _find_staff(code: str) -> Staff | None:
    return (
        Staff.objects.select_for_update()
        .select_related("event", "user")
        .filter(staff_code=code, event__status__in=[Event.Status.SETUP, Event.Status.LIVE])
        .order_by("-event__date")
        .first()
    )


def pin_login(data: dict) -> dict[str, Any]:
    """Returns the session, or raises. A wrong PIN is committed before the error is raised."""
    raw_phone = str(data.get("staff_code") or "").strip()
    pin = str(data.get("pin") or "").strip()
    label = str(data.get("device_label") or "").strip()
    if not raw_phone or not pin:
        raise ApiError("validation_error", "Type your phone number and PIN.")
    # Staff sign in with their own phone number, stored normalised: 0712 345 678 and +254712345678 match.
    code = try_normalise_phone(raw_phone)
    try:
        install_id = parse_uuid(data.get("device_id"), "device_id")
    except ApiError:
        raise ApiError("validation_error", "This phone has no install id. Reload the app.") from None

    failure: ApiError | None = None
    with transaction.atomic():
        staff = _find_staff(code) if code else None
        moment = now()
        if staff is None or not staff.active:
            failure = ApiError("pin_invalid", "That phone number or PIN is not right.", {"tries_left": None})
        elif staff.locked_until and staff.locked_until > moment:
            failure = ApiError(
                "pin_locked",
                "Too many tries. Ask the administrator, or wait 15 minutes.",
                {"locked_until": iso(staff.locked_until)},
            )
        elif not staff.check_pin(pin):
            staff.failed_tries += 1
            if staff.failed_tries >= MAX_TRIES:
                staff.failed_tries = 0
                staff.locked_until = moment + timedelta(minutes=LOCK_MINUTES)
                failure = ApiError(
                    "pin_locked",
                    "Too many tries. Ask the administrator, or wait 15 minutes.",
                    {"locked_until": iso(staff.locked_until)},
                )
                audit(staff.event, "auth.locked", table="staff", record_id=staff.pk, staff=staff)
            else:
                failure = ApiError(
                    "pin_invalid",
                    "That phone number or PIN is not right.",
                    {"tries_left": MAX_TRIES - staff.failed_tries},
                )
                audit(
                    staff.event,
                    "auth.failed",
                    table="staff",
                    record_id=staff.pk,
                    staff=staff,
                    after={"device_label": label, "tries_left": MAX_TRIES - staff.failed_tries},
                )
            staff.save(update_fields=["failed_tries", "locked_until", "updated_at"])
    if failure is not None:
        raise failure

    with transaction.atomic():
        staff = _find_staff(code) if code else None
        assert staff is not None
        event = staff.event
        device = _claim_device(event, label, install_id)
        staff.failed_tries = 0
        staff.locked_until = None
        staff.save(update_fields=["failed_tries", "locked_until", "updated_at"])
        moment = now()
        DeviceSession.objects.filter(device=device, revoked_at__isnull=True).update(revoked_at=moment)
        token = secrets.token_urlsafe(32)
        ends_at = end_of_day(max(event.date, local_date(moment)))
        DeviceSession.objects.create(
            device=device, staff=staff, token_hash=hash_token(token), started_at=moment, ends_at=ends_at
        )
        audit(event, "auth.login", table="device", record_id=device.id, staff=staff, device=device)
        from apps.core.events import event_payload
        from apps.core.practice import data_event

        return {
            "token": token,
            "expires_at": iso(ends_at),
            "staff": staff_payload(staff),
            "device": device_payload(device),
            "event": event_payload(data_event(event), admin=view_role(staff) == ADMIN),
            "church_id_next": next_church_id_counter(device),
            # Off by decision D56: a copied lorry phone could recover every member's number. The lorry matches
            # the last 3 digits and confirms by name. Kept as a field so older app versions still parse the reply.
            "key_secret": None,
        }


def _claim_device(event: Event, label: str, install_id) -> Device:
    devices = Device.objects.select_for_update().filter(event=event)
    device = (
        devices.filter(label__iexact=label).first()
        if label
        else devices.filter(install_id=install_id).first()
    )
    if device is None:
        raise ApiError(
            "device_unknown",
            "This phone label is not set up. Ask the administrator for the label to use.",
            {"device_label": label},
        )
    if device.revoked:
        raise ApiError("device_unknown", "This phone label was switched off. Ask the administrator.")
    if device.install_id is None:
        other = devices.filter(install_id=install_id).exclude(id=device.id).first()
        if other is not None:
            # The same phone is taking a new label: let go of the old one.
            other.install_id = None
            other.save(update_fields=["install_id", "updated_at"])
            DeviceSession.objects.filter(device=other, revoked_at__isnull=True).update(revoked_at=now())
        device.install_id = install_id
        device.save(update_fields=["install_id", "updated_at"])
    elif device.install_id != install_id:
        raise ApiError(
            "device_taken",
            f"{device.label} is already used by another phone. Ask the administrator to release it.",
            {"device_label": device.label},
        )
    return device


def logout(session: DeviceSession) -> None:
    if session.revoked_at is None:
        session.revoked_at = now()
        session.save(update_fields=["revoked_at", "updated_at"])


def staff_for_action(session: DeviceSession, staff_ref: Any, at) -> Staff:
    """Brief 7.3: staff_id is accepted only if a DeviceSession shows that person was signed in on this phone
    at the action's time. Actions queued before a hand-over to another person keep their author."""
    if not staff_ref or str(staff_ref) == str(session.staff_id):
        return session.staff
    try:
        staff_id = int(str(staff_ref))
    except ValueError:
        raise ApiError(
            "staff_mismatch", "This action was saved by someone not signed in on this phone."
        ) from None
    window = (
        DeviceSession.objects.select_related("staff", "staff__event")
        .filter(device_id=session.device_id, staff_id=staff_id, started_at__lte=at + timedelta(minutes=2))
        .filter(Q(revoked_at__isnull=True) | Q(revoked_at__gte=at - timedelta(minutes=2)))
        .filter(ends_at__gte=at)
        .first()
    )
    if window is None:
        raise ApiError("staff_mismatch", "This action was saved by someone not signed in on this phone.")
    return window.staff


@transaction.atomic
def revoke_staff(ctx: Ctx, staff_id: Any, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, ADMIN)
    reason = require_reason(payload.get("reason"))
    staff = Staff.objects.select_for_update().filter(event=ctx.people_event, pk=staff_id).first()
    if staff is None:
        raise missing(staff_id, "staff member")
    staff.active = False
    staff.save(update_fields=["active", "updated_at"])
    ended = DeviceSession.objects.filter(staff=staff, revoked_at__isnull=True).update(revoked_at=now())
    audit(
        ctx.event,
        "staff.revoke",
        table="staff",
        record_id=staff.pk,
        staff=ctx.staff,
        device=ctx.device,
        after={"sessions_ended": ended},
        reason=reason,
    )
    return {"staff": staff_payload(staff), "sessions_ended": ended}


@transaction.atomic
def unlock_staff(ctx: Ctx, staff_id: Any, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, ADMIN)
    staff = Staff.objects.select_for_update().filter(event=ctx.people_event, pk=staff_id).first()
    if staff is None:
        raise missing(staff_id, "staff member")
    staff.failed_tries = 0
    staff.locked_until = None
    staff.active = True
    staff.save(update_fields=["failed_tries", "locked_until", "active", "updated_at"])
    audit(
        ctx.event,
        "staff.unlock",
        table="staff",
        record_id=staff.pk,
        staff=ctx.staff,
        device=ctx.device,
        reason=str(payload.get("reason") or ""),
    )
    return {"staff": staff_payload(staff)}


@transaction.atomic
def revoke_device(ctx: Ctx, device_id: Any, payload: dict, *, release: bool = False) -> dict[str, Any]:
    """Revoke: the label is switched off. Release: the label is freed so another phone can take it."""
    require_role(ctx.staff, ADMIN)
    reason = require_reason(payload.get("reason"))
    device = (
        Device.objects.select_for_update()
        .filter(event=ctx.people_event, id=parse_uuid(device_id, "id"))
        .first()
    )
    if device is None:
        raise missing(device_id, "device")
    if release:
        device.install_id = None
        device.revoked = False
    else:
        device.revoked = True
    device.save(update_fields=["install_id", "revoked", "updated_at"])
    ended = DeviceSession.objects.filter(device=device, revoked_at__isnull=True).update(revoked_at=now())
    audit(
        ctx.event,
        "device.release" if release else "device.revoke",
        table="device",
        record_id=device.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"sessions_ended": ended},
        reason=reason,
    )
    return {"device": device_payload(device), "sessions_ended": ended}


def record_sync(session: DeviceSession, *, cursor: int, outbox_pending: int | None, app_version: str) -> None:
    """Each sync reports the phone's health for the Admin board."""
    fields = {"last_sync_at": now(), "last_cursor": cursor}
    if outbox_pending is not None:
        fields["outbox_pending"] = max(0, outbox_pending)
    if app_version:
        fields["app_version"] = app_version[:20]
    Device.objects.filter(id=session.device_id).update(**fields)
