"""The critical path: handing out a basket or a guest pack (brief 6.3).

Order of guards, for a basket:
  1. idempotency: the handout id is the client action id, so a replay returns the stored result;
  2. ``select_for_update`` on the household row, then the idempotency check again under the lock;
  3. the checks: no live handout, house not waiting for a deacon, event live;
  4. the insert, with the partial unique index ``uq_one_live_handout_per_household`` as the final guard;
  5. a refused second claim writes a Conflict row and returns 409 with who, where and when;
  6. AuditLog and ChangeLog rows in the same transaction.

A refusal is returned, never raised, so that its Conflict row commits. Do not change this file without running
tests/handout/test_concurrency.py.
"""

from dataclasses import dataclass, field
from datetime import timedelta
from typing import Any

from django.db import IntegrityError, transaction

from apps.core.audit import audit
from apps.core.changelog import emit
from apps.core.context import Ctx
from apps.core.errors import ApiError, envelope
from apps.core.locks import lock_slip
from apps.core.permissions import ADMIN, LORRY, require_deacon, require_not_own, require_role
from apps.core.refs import missing, parse_uuid, require_live, require_reason
from apps.core.timeutil import clock, iso, now, parse_client_time
from apps.core.uuid7 import derived_uuid
from apps.registry.models import BLOCKING_FLAG_TYPES, Flag, Household
from apps.registry.payloads import emit_flag, emit_household
from apps.registry.services import lock_household, raise_flag, recompute

from .models import Conflict, Handout

CONFLICT_ROLES = ("admin",)
MAX_PAPER_TICKS = 500


@dataclass
class Result:
    """What a handout attempt produced. ``status`` is the HTTP status the action maps to."""

    status: int
    body: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.status < 400


# ----------------------------------------------------------------------------- payloads


def handout_payload(handout: Handout) -> dict[str, Any]:
    return {
        "id": str(handout.id),
        "household_id": str(handout.household_id) if handout.household_id else None,
        "guest_id": str(handout.guest_id) if handout.guest_id else None,
        "slip_number": handout.guest_slip_number,
        "basket_size": handout.basket_size,
        "device": handout.device.label if handout.device_id and handout.device else None,
        "staff": handout.staff.display_name if handout.staff_id and handout.staff else None,
        "vouched_by": handout.vouched_by.display_name
        if handout.vouched_by_id and handout.vouched_by
        else None,
        "handed_at": iso(handout.handed_at_device),
        "received_at": iso(handout.received_at),
        "voided_at": iso(handout.voided_at),
        "void_reason": handout.void_reason,
        "outside_range": handout.outside_range,
        "source": handout.source,
    }


def conflict_payload(conflict: Conflict) -> dict[str, Any]:
    winning = conflict.winning_handout
    household = conflict.household
    return {
        "id": str(conflict.id),
        "status": conflict.status,
        "household_id": str(conflict.household_id) if conflict.household_id else None,
        "household_name": household.display_name if household else None,
        "slip_number": winning.guest_slip_number,
        "winning": {
            "handout_id": str(winning.id),
            "device": winning.device.label if winning.device else None,
            "staff": winning.staff.display_name if winning.staff else None,
            "at": iso(winning.handed_at_device),
        },
        "losing": {
            "action_id": str(conflict.losing_action_id),
            "device": conflict.losing_device.label if conflict.losing_device else None,
            "staff": conflict.losing_staff.display_name if conflict.losing_staff else None,
            "at": iso(conflict.losing_time),
        },
        # A claim that reached the server long after it was made was handed over without a check:
        # a basket probably went out twice, so the administrator follows it up.
        "offline": (conflict.created_at - conflict.losing_time).total_seconds() > 30,
        "resolution": conflict.resolution,
        "resolved_by": conflict.resolved_by.display_name if conflict.resolved_by else None,
        "resolved_at": iso(conflict.resolved_at),
        "created_at": iso(conflict.created_at),
    }


def emit_conflict(conflict: Conflict) -> None:
    emit(conflict.event, "conflict", conflict.id, conflict_payload(conflict), CONFLICT_ROLES)


def _with_people(handout_id) -> Handout | None:
    return (
        Handout.objects.select_related("device", "staff", "vouched_by", "household")
        .filter(id=handout_id)
        .first()
    )


def already_collected(winning: Handout, *, household: Household | None = None) -> dict[str, Any]:
    device = winning.device.label if winning.device else "another phone"
    what = "This guest's pack was" if winning.basket_size == Handout.Size.GUEST else "This household"
    verb = "handed out" if winning.basket_size == Handout.Size.GUEST else "collected"
    return envelope(
        "already_collected",
        f"{what} {verb} at {clock(winning.handed_at_device)} at {device}.",
        {
            "handout_id": str(winning.id),
            "household_id": str(winning.household_id) if winning.household_id else None,
            "household_name": household.display_name if household else None,
            "slip_number": winning.guest_slip_number,
            "device": winning.device.label if winning.device else None,
            "staff": winning.staff.display_name if winning.staff else None,
            "staff_name": winning.staff.display_name if winning.staff else None,
            "at": iso(winning.handed_at_device),
        },
    )


# ----------------------------------------------------------------------------- shared steps


def _replay(handout_id) -> Result | None:
    """The same action again: give back what happened the first time, and change nothing."""
    handout = _with_people(handout_id)
    if handout is not None:
        return Result(201, {"handout": handout_payload(handout), "replayed": True})
    conflict = (
        Conflict.objects.select_related(
            "winning_handout", "winning_handout__device", "winning_handout__staff", "household"
        )
        .filter(losing_action_id=handout_id)
        .first()
    )
    if conflict is not None:
        return Result(409, already_collected(conflict.winning_handout, household=conflict.household))
    return None


def _refuse(ctx: Ctx, action_id, *, winning: Handout, handed_at, household=None, guest=None) -> Result:
    """A second claim. Record it for the administrator and say who, where and when (rule 1)."""
    conflict = Conflict.objects.create(
        event=ctx.event,
        household=household,
        guest=guest,
        winning_handout=winning,
        losing_action_id=action_id,
        losing_device=ctx.device,
        losing_staff=ctx.staff,
        losing_time=handed_at,
    )
    audit(
        ctx.event,
        "handout.refused",
        table="handout",
        record_id=action_id,
        staff=ctx.staff,
        device=ctx.device,
        after={
            "conflict_id": str(conflict.id),
            "winning_handout": str(winning.id),
            "household_id": str(household.id) if household else None,
            "slip_number": winning.guest_slip_number,
        },
    )
    emit_conflict(conflict)
    return Result(409, already_collected(winning, household=household))


def outside_range(event, device, initial: str) -> bool:
    """Brief 9: a lorry phone has a surname range. Outside it is a warning, never a block."""
    if device is None or not initial:
        return False
    for row in event.setting("surname_split") or []:
        if row.get("device_label") == device.label:
            return not (row["from"] <= initial.upper() <= row["to"])
    return False


def _copy_age(payload: dict) -> int | None:
    try:
        value = int(str(payload.get("copy_age_seconds")))
    except (TypeError, ValueError):
        return None
    return max(0, min(value, 7 * 24 * 3600))


# ----------------------------------------------------------------------------- baskets


@transaction.atomic
def _hand_out_basket(ctx: Ctx, handout_id, payload: dict, source: str) -> Result:
    replay = _replay(handout_id)
    if replay is not None:
        return replay
    household = lock_household(ctx.event, payload.get("household_id"))
    replay = _replay(handout_id)  # again, now that this house is locked
    if replay is not None:
        return replay

    handed_at = parse_client_time(payload.get("handed_at"), ctx.at)
    live = (
        Handout.objects.select_related("device", "staff")
        .filter(household=household, voided_at__isnull=True)
        .first()
    )
    if live is not None:
        return _refuse(ctx, handout_id, winning=live, handed_at=handed_at, household=household)

    # Green check. If this phone's copy was made before the house was flagged, the person at the lorry saw a
    # green card and the basket has gone: record it, and flag it for the administrator (docs/decisions.md D36).
    copy_age = _copy_age(payload)
    blocking = household.flags.filter(status=Flag.Status.OPEN, type__in=BLOCKING_FLAG_TYPES)
    flagged_after_copy: list[str] = []
    if blocking.exists():
        copy_time = handed_at - timedelta(seconds=copy_age or 0)
        phone_saw_green = (
            household.created_at <= copy_time and not blocking.filter(created_at__lte=copy_time).exists()
        )
        if source != Handout.Source.PAPER and not phone_saw_green:
            raise ApiError(
                "needs_deacon",
                "This house needs a deacon first. Send them to the review desk.",
                {
                    "household_id": str(household.id),
                    "flags": sorted(set(blocking.values_list("type", flat=True))),
                },
            )
        flagged_after_copy = sorted(set(blocking.values_list("type", flat=True)))

    # Collecting for someone who cannot come: a named deacon vouches, never for their own family.
    vouched_by = None
    if payload.get("vouched_by"):
        vouched_by = _vouching_staff(ctx, payload["vouched_by"])
        require_deacon(vouched_by)
        require_not_own(vouched_by, household)

    try:
        with transaction.atomic():
            handout = Handout.objects.create(
                id=handout_id,
                event=ctx.event,
                household=household,
                basket_size=household.basket_size,
                device=ctx.device,
                staff=ctx.staff,
                vouched_by=vouched_by,
                handed_at_device=handed_at,
                outside_range=outside_range(ctx.event, ctx.device, household.surname_initial),
                copy_age_seconds=copy_age,
                source=source,
            )
    except IntegrityError:
        # The final guard fired. Row locking should make this unreachable; if it happens, it is a refusal.
        winning = (
            Handout.objects.select_related("device", "staff")
            .filter(household=household, voided_at__isnull=True)
            .first()
        )
        if winning is None:
            raise
        if winning.id == handout_id:
            return Result(201, {"handout": handout_payload(winning), "replayed": True})
        return _refuse(ctx, handout_id, winning=winning, handed_at=handed_at, household=household)

    household.status = Household.Status.RED
    household.collected_at = handed_at
    household.save(update_fields=["status", "collected_at", "updated_at"])
    closed: list[Flag] = []
    for flag in household.flags.filter(type=Flag.Type.LARGE_SIZE, status=Flag.Status.OPEN):
        flag.status = Flag.Status.RESOLVED
        flag.resolution = Flag.Resolution.AUTO
        flag.reason = "Collected before a deacon confirmed a large basket."
        flag.resolved_at = now()
        flag.save()
        closed.append(flag)
    if flagged_after_copy:
        closed.append(
            raise_flag(
                ctx,
                Flag.Type.OFFLINE_CONFLICT,
                household=household,
                details={
                    "reason": "flagged_after_copy",
                    "flags": flagged_after_copy,
                    "handout_id": str(handout.id),
                    "device": ctx.device.label if ctx.device else None,
                },
            )
        )

    audit(
        ctx.event,
        "handout.paper" if source == Handout.Source.PAPER else "handout.create",
        table="handout",
        record_id=handout.id,
        staff=ctx.staff,
        device=ctx.device,
        after={
            "household_id": str(household.id),
            "basket_size": handout.basket_size,
            "handed_at": iso(handed_at),
            "vouched_by": vouched_by.display_name if vouched_by else None,
            "outside_range": handout.outside_range,
            "copy_age_seconds": copy_age,
            "flagged_after_copy": flagged_after_copy,
        },
    )
    handout = _with_people(handout.id) or handout
    for flag in closed:
        emit_flag(flag)
    emit_household(household)
    return Result(
        201,
        {
            "handout": handout_payload(handout),
            "flags": [{"id": str(f.id), "type": f.type} for f in closed if f.status == Flag.Status.OPEN],
        },
    )


def _vouching_staff(ctx: Ctx, staff_ref: Any):
    from apps.accounts.models import Staff

    try:
        staff_id = int(str(staff_ref))
    except ValueError:
        raise ApiError("validation_error", "Choose the deacon who vouched.") from None
    staff = Staff.objects.filter(event=ctx.people_event, pk=staff_id, active=True).first()
    if staff is None:
        raise ApiError("not_found", "That deacon was not found.", {"vouched_by": str(staff_ref)})
    return staff


# ----------------------------------------------------------------------------- guest packs


@transaction.atomic
def _hand_out_guest_pack(ctx: Ctx, handout_id, payload: dict) -> Result:
    from apps.guests.models import Guest
    from apps.guests.services import check_slip_allowed, emit_guest

    replay = _replay(handout_id)
    if replay is not None:
        return replay
    guest = None
    if payload.get("guest_id"):
        guest_id = parse_uuid(payload["guest_id"], "guest_id")
        guest = Guest.objects.filter(event=ctx.event, id=guest_id).first()
        if guest is None and not payload.get("slip_number"):
            raise missing(guest_id, "guest")
    slip = guest.slip_number if guest is not None else _slip_number(payload.get("slip_number"))
    check_slip_allowed(ctx.event, slip)
    lock_slip(slip)
    replay = _replay(handout_id)
    if replay is not None:
        return replay
    guest = Guest.objects.select_for_update().filter(event=ctx.event, slip_number=slip).first()

    handed_at = parse_client_time(payload.get("handed_at"), ctx.at)
    live = (
        Handout.objects.select_related("device", "staff")
        .filter(event=ctx.event, guest_slip_number=slip, voided_at__isnull=True)
        .first()
    )
    if live is not None:
        return _refuse(ctx, handout_id, winning=live, handed_at=handed_at, guest=guest)

    try:
        with transaction.atomic():
            handout = Handout.objects.create(
                id=handout_id,
                event=ctx.event,
                guest=guest,
                guest_slip_number=slip,
                basket_size=Handout.Size.GUEST,
                device=ctx.device,
                staff=ctx.staff,
                handed_at_device=handed_at,
                copy_age_seconds=_copy_age(payload),
                source=Handout.Source.APP,
            )
    except IntegrityError:
        winning = (
            Handout.objects.select_related("device", "staff")
            .filter(event=ctx.event, guest_slip_number=slip, voided_at__isnull=True)
            .first()
        )
        if winning is None:
            raise
        if winning.id == handout_id:
            return Result(201, {"handout": handout_payload(winning), "replayed": True})
        return _refuse(ctx, handout_id, winning=winning, handed_at=handed_at, guest=guest)

    if guest is not None:
        guest.served_at = handed_at
        guest.left_at = None
        guest.save(update_fields=["served_at", "left_at", "updated_at"])
    audit(
        ctx.event,
        "handout.guest",
        table="handout",
        record_id=handout.id,
        staff=ctx.staff,
        device=ctx.device,
        after={
            "slip_number": slip,
            "guest_id": str(guest.id) if guest else None,
            "handed_at": iso(handed_at),
        },
    )
    if guest is not None:
        emit_guest(guest)
    return Result(201, {"handout": handout_payload(_with_people(handout.id) or handout)})


def _slip_number(value: Any) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise ApiError(
            "validation_error", "Type the slip number.", {"fields": {"slip_number": "Required."}}
        ) from None
    if number <= 0 or number > 1_000_000:
        raise ApiError("validation_error", "Slip numbers are whole numbers above 0.")
    return number


# ----------------------------------------------------------------------------- public services


def hand_out(ctx: Ctx, payload: dict) -> Result:
    """handout.create: one basket for a household, or one pack for a guest slip."""
    require_role(ctx.staff, LORRY, ADMIN)
    require_live(ctx.event)
    handout_id = ctx.action_id or parse_uuid(payload.get("id"), "id")
    if payload.get("household_id"):
        return _hand_out_basket(ctx, handout_id, payload, Handout.Source.APP)
    if payload.get("guest_id") or payload.get("slip_number"):
        return _hand_out_guest_pack(ctx, handout_id, payload)
    raise ApiError("validation_error", "Choose a household, or type a guest's slip number.")


def paper_catchup(ctx: Ctx, payload: dict) -> Result:
    """paper.catchup: the ticks from the printed list after an outage. Each tick stands alone."""
    require_role(ctx.staff, ADMIN)
    require_live(ctx.event)
    ticks = payload.get("ticks")
    if not isinstance(ticks, list) or not ticks or len(ticks) > MAX_PAPER_TICKS:
        raise ApiError("validation_error", "Tick at least one household.")
    batch_id = ctx.action_id or parse_uuid(payload.get("id"), "id")
    results = []
    applied = conflicts = 0
    for tick in ticks:
        household_ref = tick.get("household_id") if isinstance(tick, dict) else tick
        row: dict[str, Any] = {"household_id": str(household_ref)}
        try:
            tick_id = derived_uuid(batch_id, f"paper:{parse_uuid(household_ref, 'household_id')}")
            outcome = _hand_out_basket(
                ctx,
                tick_id,
                {
                    "household_id": household_ref,
                    "handed_at": (tick.get("handed_at") if isinstance(tick, dict) else None)
                    or payload.get("handed_at"),
                },
                Handout.Source.PAPER,
            )
        except ApiError as exc:
            row.update(status="rejected", error=exc.as_dict())
        else:
            if outcome.ok:
                applied += 1
                row.update(status="applied", handout_id=outcome.body["handout"]["id"])
            else:
                conflicts += 1
                row.update(status="conflict", error=outcome.body["error"])
        results.append(row)
    return Result(200, {"ticks": results, "applied": applied, "conflicts": conflicts})


@transaction.atomic
def void(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """handout.void: Admin only, with a reason (docs/decisions.md D22). The house can then collect again."""
    from apps.guests.models import Guest
    from apps.guests.services import emit_guest

    require_role(ctx.staff, ADMIN)
    reason = require_reason(payload.get("reason"))
    handout_id = parse_uuid(payload.get("handout_id"), "handout_id")
    found = Handout.objects.filter(event=ctx.event, id=handout_id).first()
    if found is None:
        raise missing(handout_id, "handout")
    household = (
        lock_household(ctx.event, found.household_id, follow_merge=False) if found.household_id else None
    )
    if found.guest_slip_number:
        lock_slip(found.guest_slip_number)
    handout = Handout.objects.select_for_update().get(id=handout_id)
    if handout.voided_at is not None:
        return {"handout": handout_payload(handout), "replayed": True}
    before = handout_payload(handout)
    handout.voided_at = now()
    handout.void_reason = reason
    handout.voided_by = ctx.staff
    handout.save(update_fields=["voided_at", "void_reason", "voided_by", "updated_at"])
    guest = None
    if handout.guest_id:
        guest = Guest.objects.select_for_update().filter(id=handout.guest_id).first()
        if guest is not None:
            guest.served_at = None
            guest.save(update_fields=["served_at", "updated_at"])
    if household is not None:
        recompute(household)
    audit(
        ctx.event,
        "handout.void",
        table="handout",
        record_id=handout.id,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after=handout_payload(handout),
        reason=reason,
    )
    if household is not None:
        emit_household(household)
    if guest is not None:
        emit_guest(guest)
    return {"handout": handout_payload(_with_people(handout.id) or handout)}


@transaction.atomic
def resolve_conflict(ctx: Ctx, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, ADMIN)
    reason = require_reason(payload.get("reason") or payload.get("resolution"))
    conflict_id = parse_uuid(payload.get("conflict_id"), "conflict_id")
    conflict = Conflict.objects.select_for_update().filter(event=ctx.event, id=conflict_id).first()
    if conflict is None:
        raise missing(conflict_id, "conflict")
    if conflict.status == Conflict.Status.RESOLVED:
        raise ApiError("already_resolved", "This conflict has already been settled.")
    conflict.status = Conflict.Status.RESOLVED
    conflict.resolution = reason
    conflict.resolved_by = ctx.staff
    conflict.resolved_at = now()
    conflict.save()
    audit(
        ctx.event,
        "conflict.resolve",
        table="conflict",
        record_id=conflict.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"status": conflict.status},
        reason=reason,
    )
    conflict = Conflict.objects.select_related(
        "winning_handout__device",
        "winning_handout__staff",
        "losing_device",
        "losing_staff",
        "household",
        "resolved_by",
    ).get(id=conflict.id)
    emit_conflict(conflict)
    return {"conflict": conflict_payload(conflict)}
