"""Staff managed inside the app (Part 4): add, edit, deactivate, reactivate, reset PIN, change own PIN.

Admin and developer may manage staff without break-glass. Every change is audited on the real event with
before and after values; a PIN or PIN hash is never written to the log.
"""

from datetime import timedelta
from typing import Any

from django.contrib.auth import get_user_model
from django.contrib.auth.models import Group
from django.db import transaction

from apps.core.audit import audit
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, DEVELOPER
from apps.core.refs import missing, require_reason
from apps.core.timeutil import now
from apps.registry.normalise import InvalidPhone, normalise_phone

from .models import ROLE_GROUPS, DeviceSession, Role, Staff

DEFAULT_PIN = "1234"
WEAK_PINS = {"1234", "0000", "1111"}


def pin_problem(pin: str, phone: str) -> str | None:
    """Why a chosen PIN is not allowed, or None."""
    if not pin.isdigit() or not 4 <= len(pin) <= 6:
        return "Your PIN must be 4 to 6 digits."
    if pin in WEAK_PINS:
        return "That PIN is too easy to guess. Choose another."
    digits = "".join(c for c in phone if c.isdigit())
    if pin == digits[-4:]:
        return "Your PIN can't be the last 4 digits of your phone number."
    return None


def snapshot(staff: Staff) -> dict[str, Any]:
    """What the audit log may hold about a staff member: never the PIN or its hash."""
    return {
        "phone": staff.staff_code,
        "name": staff.display_name,
        "role": staff.role,
        "is_named_deacon": staff.is_named_deacon,
        "active": staff.active,
        "must_change_pin": staff.must_change_pin,
    }


def _manager(ctx: Ctx) -> None:
    if ctx.staff.role not in (ADMIN, DEVELOPER):
        raise ApiError("role_forbidden", "Only an administrator or developer can manage staff.")


def _role(raw: Any) -> str:
    role = str(raw or "")
    if role not in Role.values:
        raise ApiError("validation_error", "Choose a role.", {"fields": {"role": "Choose a role."}})
    return role


def _name(raw: Any) -> str:
    name = " ".join(str(raw or "").split())[:80]
    if len(name) < 2:
        raise ApiError("validation_error", "Type their name.", {"fields": {"name": "Type their name."}})
    return name


def _get(ctx: Ctx, staff_id: Any) -> Staff:
    staff = Staff.objects.select_for_update().filter(event=ctx.people_event, pk=staff_id).first()
    if staff is None:
        raise missing(staff_id, "staff member")
    return staff


def _log(ctx: Ctx, action: str, staff: Staff, before: dict | None, reason: str = "") -> None:
    audit(
        ctx.people_event,
        action,
        table="staff",
        record_id=staff.pk,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after=snapshot(staff),
        reason=reason,
    )


def _end_sessions(staff: Staff) -> int:
    return DeviceSession.objects.filter(staff=staff, revoked_at__isnull=True).update(revoked_at=now())


def make_staff(event, phone: str, name: str, role: str, deacon: bool, pin: str, must_change: bool) -> Staff:
    """Shared by the Staff screen and the create_staff command."""
    if Staff.objects.filter(event=event, staff_code=phone).exists():
        raise ApiError("staff_exists", f"Someone with phone {phone} is already on the staff list.")
    user = get_user_model().objects.create(
        username=f"staff-{event.id.hex[:8]}-{phone.lstrip('+')}", first_name=name[:150]
    )
    user.set_unusable_password()  # staff PINs never sign in to Django admin
    user.save()
    group, _ = Group.objects.get_or_create(name=ROLE_GROUPS[Role(role)])
    user.groups.add(group)
    staff = Staff(
        user=user,
        event=event,
        staff_code=phone,
        display_name=name,
        role=role,
        is_named_deacon=deacon,
        must_change_pin=must_change,
    )
    staff.set_pin(pin)
    staff.save()
    return staff


def _set_group(staff: Staff) -> None:
    staff.user.groups.clear()
    group, _ = Group.objects.get_or_create(name=ROLE_GROUPS[Role(staff.role)])
    staff.user.groups.add(group)


@transaction.atomic
def create(ctx: Ctx, data: dict) -> Staff:
    _manager(ctx)
    try:
        phone = normalise_phone(str(data.get("phone") or ""))
    except InvalidPhone:
        raise ApiError(
            "validation_error",
            "That is not a valid mobile number.",
            {"fields": {"phone": "That is not a valid mobile number."}},
        ) from None
    staff = make_staff(
        ctx.people_event,
        phone,
        _name(data.get("name")),
        _role(data.get("role")),
        bool(data.get("is_named_deacon")),
        DEFAULT_PIN,
        must_change=True,
    )
    _log(ctx, "staff.create", staff, None)
    return staff


@transaction.atomic
def update(ctx: Ctx, staff_id: Any, data: dict) -> Staff:
    _manager(ctx)
    staff = _get(ctx, staff_id)
    before = snapshot(staff)
    if "name" in data:
        staff.display_name = _name(data.get("name"))
    if "role" in data:
        role = _role(data.get("role"))
        if staff.pk == ctx.staff.pk and role != staff.role:
            raise ApiError("validation_error", "You can't change your own role.")
        staff.role = role
    if "is_named_deacon" in data:
        staff.is_named_deacon = bool(data.get("is_named_deacon"))
    if snapshot(staff) == before:
        return staff
    staff.save()
    if before["role"] != staff.role:
        _set_group(staff)
        _end_sessions(staff)  # their phone signs in again with the new role's view
    _log(ctx, "staff.update", staff, before)
    return staff


@transaction.atomic
def set_active(ctx: Ctx, staff_id: Any, active: bool, reason: Any) -> Staff:
    _manager(ctx)
    staff = _get(ctx, staff_id)
    if staff.pk == ctx.staff.pk and not active:
        raise ApiError("validation_error", "You can't deactivate yourself.")
    text = require_reason(reason) if not active else str(reason or "")
    before = snapshot(staff)
    staff.active = active
    if active:
        staff.failed_tries = 0
        staff.locked_until = None
    staff.save()
    if not active:
        _end_sessions(staff)
    _log(ctx, "staff.reactivate" if active else "staff.deactivate", staff, before, text)
    return staff


@transaction.atomic
def reset_pin(ctx: Ctx, staff_id: Any) -> Staff:
    _manager(ctx)
    staff = _get(ctx, staff_id)
    before = snapshot(staff)
    staff.set_pin(DEFAULT_PIN)
    staff.must_change_pin = True
    staff.failed_tries = 0
    staff.locked_until = None
    staff.save()
    _end_sessions(staff)
    _log(ctx, "staff.pin_reset", staff, before)
    return staff


def change_own_pin(ctx: Ctx, data: dict) -> Staff:
    """Any signed-in person, including one whose PIN must change. A wrong current PIN counts towards the
    lockout like a wrong PIN at sign-in, and is committed before the error is raised."""
    from .services import LOCK_MINUTES, MAX_TRIES

    old = str(data.get("old_pin") or "").strip()
    new = str(data.get("new_pin") or "").strip()
    failure: ApiError | None = None
    with transaction.atomic():
        staff = Staff.objects.select_for_update().get(pk=ctx.staff.pk)
        if staff.must_change_pin and not old:
            old = DEFAULT_PIN if staff.check_pin(DEFAULT_PIN) else old  # they have just signed in with it
        if not staff.check_pin(old):
            staff.failed_tries += 1
            if staff.failed_tries >= MAX_TRIES:
                staff.failed_tries = 0
                staff.locked_until = now() + timedelta(minutes=LOCK_MINUTES)
                _end_sessions(staff)
                audit(ctx.people_event, "auth.locked", table="staff", record_id=staff.pk, staff=staff)
                failure = ApiError("pin_locked", "Too many tries. Ask the administrator, or wait 15 minutes.")
            else:
                failure = ApiError(
                    "pin_invalid",
                    "Your current PIN is not right.",
                    {"tries_left": MAX_TRIES - staff.failed_tries},
                )
            staff.save(update_fields=["failed_tries", "locked_until", "updated_at"])
    if failure is not None:
        raise failure
    problem = pin_problem(new, ctx.staff.staff_code)
    if problem is None and new == old:
        problem = "Choose a PIN that is different from your current one."
    if problem:
        raise ApiError("pin_weak", problem)
    with transaction.atomic():
        staff = Staff.objects.select_for_update().get(pk=ctx.staff.pk)
        before = snapshot(staff)
        staff.set_pin(new)
        staff.must_change_pin = False
        staff.failed_tries = 0
        staff.save()
        _log(ctx, "staff.pin_change", staff, before)
    return staff
