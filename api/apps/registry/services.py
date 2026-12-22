"""Registration, linking, review and basket sizes. Every rule runs here, on the server, in a transaction."""

from typing import Any

from django.db import transaction
from django.db.models import Q

from apps.core.audit import audit
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, DESK, acts_as_admin, require_deacon, require_not_own, require_role
from apps.core.refs import missing, parse_uuid, require_live, require_reason
from apps.core.timeutil import iso, now

from . import matching
from .models import BLOCKING_FLAG_TYPES, Flag, Household, Person
from .normalise import (
    InvalidPhone,
    clean_display_name,
    is_church_id,
    mask_phone,
    normalise_name,
    normalise_phone,
    surname_initial,
)
from .payloads import emit_flag, emit_household, emit_person, flag_payload, household_payload, person_payload

MAX_PEOPLE_PER_REQUEST = 30


# ----------------------------------------------------------------------------- helpers


def lock_household(event, household_id: Any, *, follow_merge: bool = True) -> Household:
    """select_for_update on a house; a merged-away house resolves to the house it was merged into."""
    hid = parse_uuid(household_id, "household_id")
    seen: set = set()
    while True:
        household = Household.objects.select_for_update().filter(event=event, id=hid).first()
        if household is None:
            raise missing(hid, "household")
        if not follow_merge or not household.merged_into_id or household.merged_into_id in seen:
            return household
        seen.add(household.id)
        hid = household.merged_into_id


def _phone_or_error(raw: Any, field: str) -> str:
    try:
        return normalise_phone(raw)
    except InvalidPhone as exc:
        raise ApiError("validation_error", str(exc), {"fields": {field: str(exc)}}) from None


def _optional_phone(raw: Any, field: str) -> str:
    return _phone_or_error(raw, field) if str(raw or "").strip() else ""


def snapshot(household: Household) -> dict:
    return {
        "key": household.key,
        "key_type": household.key_type,
        "status": household.status,
        "size": household.size,
        "basket_size": household.basket_size,
        "display_name": household.display_name,
        "merged_into": str(household.merged_into_id) if household.merged_into_id else None,
        "people": [str(pid) for pid in household.people.values_list("id", flat=True)],
    }


def raise_flag(ctx: Ctx, flag_type: str, *, household=None, person=None, details=None) -> Flag:
    return Flag.objects.create(
        event=ctx.event, household=household, person=person, type=flag_type, details=details or {}
    )


def auto_resolve(flag: Flag, reason: str) -> None:
    flag.status = Flag.Status.RESOLVED
    flag.resolution = Flag.Resolution.AUTO
    flag.reason = reason
    flag.resolved_at = now()
    flag.save(update_fields=["status", "resolution", "reason", "resolved_at", "updated_at"])


def recompute(household: Household) -> Household:
    """Size, display name, surname initial and status (red, orange, green) from the rows themselves."""
    people = list(household.people.order_by("created_at"))
    household.size = len(people)
    lead = next((p for p in people if p.kind == Person.Kind.ADULT), people[0] if people else None)
    household.display_name = lead.full_name if lead else household.key
    household.surname_initial = surname_initial(household.display_name)
    if household.merged_into_id is None:
        if household.handouts.filter(voided_at__isnull=True).exists():
            household.status = Household.Status.RED
        elif household.flags.filter(status=Flag.Status.OPEN, type__in=BLOCKING_FLAG_TYPES).exists():
            household.status = Household.Status.ORANGE
        else:
            household.status = Household.Status.GREEN
        if household.status != Household.Status.RED:
            household.collected_at = None
    household.save()
    return household


def suggest_large(ctx: Ctx, household: Household) -> Flag | None:
    """A house at or above the cut-off gets a large_size flag for a deacon (before handout starts)."""
    if ctx.event.is_locked or household.merged_into_id or household.status == Household.Status.RED:
        return None
    cutoff = ctx.event.setting("large_cutoff")
    open_flag = household.flags.filter(type=Flag.Type.LARGE_SIZE, status=Flag.Status.OPEN).first()
    if household.size >= cutoff and household.basket_size != Household.BasketSize.LARGE:
        if open_flag is None:
            return raise_flag(
                ctx,
                Flag.Type.LARGE_SIZE,
                household=household,
                details={"size": household.size, "cutoff": cutoff},
            )
    elif open_flag is not None and household.size < cutoff:
        auto_resolve(open_flag, "House is below the large basket cut-off.")
        return open_flag
    return None


def _create_person(ctx: Ctx, household: Household | None, data: dict) -> Person:
    if not isinstance(data, dict):
        raise ApiError("validation_error", "Each person needs a name.")
    pid = parse_uuid(data.get("id"), "person.id")
    if Person.objects.filter(id=pid).exists():
        raise ApiError("validation_error", "This person id is already used.", {"fields": {"id": "Taken."}})
    full_name = clean_display_name(data.get("full_name"))
    if not full_name or len(full_name) > 120:
        raise ApiError("validation_error", "Type the person's name.", {"fields": {"full_name": "Required."}})
    kind = data.get("kind") or Person.Kind.ADULT
    if kind not in Person.Kind.values:
        raise ApiError(
            "validation_error", "Choose adult, youth or child.", {"fields": {"kind": "Not valid."}}
        )
    return Person.objects.create(
        id=pid,
        household=household,
        event=ctx.event,
        full_name=full_name,
        name_norm=normalise_name(full_name),
        phone=_optional_phone(data.get("phone"), "phone"),
        kind=kind,
        parent1_name=clean_display_name(data.get("parent1_name"))[:120],
        parent2_name=clean_display_name(data.get("parent2_name"))[:120],
        parent1_phone=_optional_phone(data.get("parent1_phone"), "parent1_phone"),
        parent2_phone=_optional_phone(data.get("parent2_phone"), "parent2_phone"),
        parents_elsewhere=bool(data.get("parents_elsewhere", False)),
        registered_by=ctx.staff,
        device=ctx.device,
    )


def _pair_flag_exists(household_id, other_household_id) -> bool:
    return Flag.objects.filter(
        Q(household_id=household_id, details__other_household_id=str(other_household_id))
        | Q(household_id=other_household_id, details__other_household_id=str(household_id)),
        type__in=[Flag.Type.POSSIBLE_DUPLICATE, Flag.Type.NEAR_MATCH],
        status=Flag.Status.OPEN,
    ).exists()


def _matching_flags(ctx: Ctx, household: Household | None, people: list[Person]) -> list[Flag]:
    """Flag, never link: name matches, same surname and initial in one house, phone typos."""
    flags: list[Flag] = []
    threshold = ctx.event.setting("name_match_threshold")
    for hit in matching.duplicate_hits(ctx.event, people, threshold):
        if hit.same_household:
            if Flag.objects.filter(
                household_id=hit.person.household_id,
                type=Flag.Type.POSSIBLE_DUPLICATE,
                status=Flag.Status.OPEN,
                details__other_person_id=str(hit.other_person_id),
            ).exists():
                continue
        elif _pair_flag_exists(hit.person.household_id, hit.other_household_id):
            continue
        other_house = (
            Household.objects.select_related("device").filter(id=hit.other_household_id).first()
            if not hit.same_household
            else None
        )
        flags.append(
            raise_flag(
                ctx,
                Flag.Type.POSSIBLE_DUPLICATE,
                household=hit.person.household,
                person=hit.person,
                details={
                    "other_person_id": str(hit.other_person_id),
                    "other_person_name": hit.other_name,
                    "other_household_id": str(hit.other_household_id),
                    "other_household_name": other_house.display_name if other_house else None,
                    "other_device": other_house.device.label if other_house and other_house.device else None,
                    "other_registered_at": iso(other_house.created_at) if other_house else None,
                    "same_household": hit.same_household,
                    "score": round(hit.score),
                },
            )
        )
    if household is not None:
        for other_id, other_key in matching.phone_neighbours(ctx.event, household):
            if _pair_flag_exists(household.id, other_id):
                continue
            flags.append(
                raise_flag(
                    ctx,
                    Flag.Type.NEAR_MATCH,
                    household=household,
                    details={
                        "reason": "phone_one_digit_apart",
                        "other_household_id": str(other_id),
                        "other_key_masked": mask_phone(other_key),
                    },
                )
            )
    return flags


def _join_parked_youths(ctx: Ctx, household: Household) -> tuple[list[Person], list[Flag]]:
    """A parent has registered: youths waiting for this house join it by themselves."""
    joined: list[Person] = []
    resolved: list[Flag] = []
    threshold = ctx.event.setting("name_match_threshold")
    for youth in matching.parked_youths_pointing_at(ctx.event, household):
        link = matching.link_youth(
            ctx.event,
            parent_names=[youth.parent1_name, youth.parent2_name],
            parent_phones=[youth.parent1_phone, youth.parent2_phone],
            threshold=threshold,
        )
        if link.household_id != household.id:
            continue
        youth.household = household
        youth.save(update_fields=["household", "updated_at"])
        for flag in youth.flags.filter(status=Flag.Status.OPEN):
            auto_resolve(flag, "A parent registered, so the youth joined their house.")
            resolved.append(flag)
        joined.append(youth)
    return joined, resolved


# ----------------------------------------------------------------------------- registration


@transaction.atomic
def create_household(ctx: Ctx, payload: dict) -> dict:
    require_role(ctx.staff, DESK, ADMIN)
    require_live(ctx.event)
    hid = parse_uuid(payload.get("id"), "id")
    if Household.objects.filter(id=hid).exists():
        raise ApiError("validation_error", "This household id is already used.", {"fields": {"id": "Taken."}})
    key_type = payload.get("key_type") or Household.KeyType.PHONE
    if key_type == Household.KeyType.PHONE:
        key = _phone_or_error(payload.get("key"), "key")
    elif key_type == Household.KeyType.CHURCH_ID:
        key = str(payload.get("key") or "").strip().upper()
        if not is_church_id(key):
            raise ApiError(
                "validation_error", "A church ID looks like D3-017.", {"fields": {"key": "Not valid."}}
            )
    else:
        raise ApiError("validation_error", "key_type must be phone or church_id.")
    people_in = payload.get("people") or []
    if not isinstance(people_in, list) or not people_in or len(people_in) > MAX_PEOPLE_PER_REQUEST:
        raise ApiError("validation_error", "Add at least one person.", {"fields": {"people": "Required."}})

    existing = Household.objects.select_related("device").filter(event=ctx.event, key=key).first()
    if existing is not None:
        raise ApiError(
            "key_taken",
            f"This number is already registered: {existing.display_name}'s house.",
            {
                "household_id": str(existing.id),
                "display_name": existing.display_name,
                "device": existing.device.label if existing.device else None,
                "at": iso(existing.created_at),
            },
        )

    shares = None
    if payload.get("shares_phone_with"):
        if key_type != Household.KeyType.CHURCH_ID:
            raise ApiError("validation_error", "A second house on a phone gets a church ID.")
        shares = lock_household(ctx.event, payload["shares_phone_with"])

    household = Household.objects.create(
        id=hid,
        event=ctx.event,
        key=key,
        key_type=key_type,
        shares_phone_with=shares,
        registered_by=ctx.staff,
        device=ctx.device,
    )
    people = [_create_person(ctx, household, data) for data in people_in]

    flags: list[Flag] = []
    if shares is not None:
        flags.append(
            raise_flag(
                ctx,
                Flag.Type.SHARED_PHONE,
                household=household,
                details={"other_household_id": str(shares.id), "other_household_name": shares.display_name},
            )
        )
        flags.append(
            raise_flag(
                ctx,
                Flag.Type.SHARED_PHONE,
                household=shares,
                details={"other_household_id": str(household.id), "church_id": key},
            )
        )
    elif key_type == Household.KeyType.CHURCH_ID:
        flags.append(
            raise_flag(ctx, Flag.Type.CHURCH_ID, household=household, details={"reason": "no_phone"})
        )

    recompute(household)
    joined, resolved = _join_parked_youths(ctx, household)
    flags += _matching_flags(ctx, household, people)
    recompute(household)
    large = suggest_large(ctx, household)
    if large is not None and large.status == Flag.Status.OPEN:
        flags.append(large)
    if shares is not None:
        recompute(shares)

    audit(
        ctx.event,
        "household.create",
        table="household",
        record_id=household.id,
        staff=ctx.staff,
        device=ctx.device,
        after={
            **snapshot(household),
            "flags": [f.type for f in flags],
            "joined": [str(y.id) for y in joined],
        },
    )
    # Change-feed writes come last: the feed lock is taken after every row lock (docs/decisions.md D29).
    emit_household(household)
    if shares is not None:
        emit_household(shares)
    for flag in flags + resolved:
        emit_flag(flag)
    for youth in joined:
        emit_person(youth)
    return {
        "household": household_payload(household),
        "flags": [flag_payload(f) for f in flags],
        "joined": [person_payload(y) for y in joined],
    }


@transaction.atomic
def add_person(ctx: Ctx, payload: dict) -> dict:
    """Add someone to a house, or link a youth through their parents, or park the youth."""
    require_role(ctx.staff, DESK, ADMIN)
    require_live(ctx.event)
    household = None
    link_reason = "chosen"
    candidates: list = []
    if payload.get("household_id"):
        household = lock_household(ctx.event, payload["household_id"])
    else:
        if payload.get("kind") != Person.Kind.YOUTH:
            raise ApiError("validation_error", "Choose a house for this person, or register a new house.")
        link = matching.link_youth(
            ctx.event,
            parent_names=[payload.get("parent1_name") or "", payload.get("parent2_name") or ""],
            parent_phones=[
                _optional_phone(payload.get("parent1_phone"), "parent1_phone"),
                _optional_phone(payload.get("parent2_phone"), "parent2_phone"),
            ],
            threshold=ctx.event.setting("name_match_threshold"),
        )
        link_reason, candidates = link.reason, link.candidates
        if link.household_id is not None:
            household = lock_household(ctx.event, link.household_id)

    before = snapshot(household) if household else None
    person = _create_person(ctx, household, payload)
    flags: list[Flag] = []
    joined: list[Person] = []
    resolved: list[Flag] = []
    if household is None:
        flag_type = Flag.Type.PARKED_YOUTH if link_reason == "no_match" else Flag.Type.NEAR_MATCH
        flags.append(
            raise_flag(
                ctx,
                flag_type,
                person=person,
                details={"reason": link_reason, "candidates": [str(c) for c in candidates]},
            )
        )
    else:
        recompute(household)
        joined, resolved = _join_parked_youths(ctx, household)
        flags += _matching_flags(ctx, None, [person])
        recompute(household)
        large = suggest_large(ctx, household)
        if large is not None and large.status == Flag.Status.OPEN:
            flags.append(large)

    audit(
        ctx.event,
        "person.add",
        table="person",
        record_id=person.id,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after={
            "person": person_payload(person),
            "household_id": str(household.id) if household else None,
            "link": link_reason,
            "flags": [f.type for f in flags],
        },
    )
    if household is not None:
        emit_household(household)
    else:
        emit_person(person)
    for flag in flags + resolved:
        emit_flag(flag)
    for youth in joined:
        emit_person(youth)
    return {
        "person": person_payload(person),
        "household": household_payload(household) if household else None,
        "link": link_reason,
        "flags": [flag_payload(f) for f in flags],
        "joined": [person_payload(y) for y in joined],
    }


# ----------------------------------------------------------------------------- review


RESOLUTIONS_BY_TYPE: dict[str, set[str]] = {
    Flag.Type.LARGE_SIZE: {Flag.Resolution.CONFIRMED, Flag.Resolution.REJECTED},
    Flag.Type.POSSIBLE_DUPLICATE: {
        Flag.Resolution.MERGED,
        Flag.Resolution.CONFIRMED,
        Flag.Resolution.REJECTED,
    },
    Flag.Type.NEAR_MATCH: {
        Flag.Resolution.MERGED,
        Flag.Resolution.CONFIRMED,
        Flag.Resolution.VOUCHED,
        Flag.Resolution.REJECTED,
    },
    Flag.Type.CHURCH_ID: {Flag.Resolution.VOUCHED, Flag.Resolution.CONFIRMED, Flag.Resolution.MERGED},
    Flag.Type.SHARED_PHONE: {Flag.Resolution.VOUCHED, Flag.Resolution.CONFIRMED, Flag.Resolution.MERGED},
    Flag.Type.PARKED_YOUTH: {Flag.Resolution.MERGED, Flag.Resolution.REJECTED},
    Flag.Type.OFFLINE_CONFLICT: {Flag.Resolution.CONFIRMED},
}


@transaction.atomic
def resolve_flag(ctx: Ctx, payload: dict) -> dict:
    """Confirm, merge, vouch or reject, with a reason. Named deacons and Admin only, never own family."""
    require_deacon(ctx.staff)
    reason = require_reason(payload.get("reason"))
    flag_id = parse_uuid(payload.get("flag_id") or payload.get("id"), "flag_id")
    flag = (
        Flag.objects.select_for_update(of=("self",))
        .select_related("household", "person", "person__household")
        .filter(event=ctx.event, id=flag_id)
        .first()
    )
    if flag is None:
        raise missing(flag_id, "flag")
    if flag.status == Flag.Status.RESOLVED:
        raise ApiError(
            "already_resolved",
            "Another deacon has already dealt with this.",
            {"resolution": flag.resolution, "resolved_at": iso(flag.resolved_at)},
        )
    resolution = payload.get("resolution")
    if resolution not in RESOLUTIONS_BY_TYPE.get(flag.type, set()):
        raise ApiError(
            "validation_error",
            "That choice does not fit this flag.",
            {"allowed": sorted(RESOLUTIONS_BY_TYPE.get(flag.type, set()))},
        )
    household = (
        lock_household(ctx.event, flag.household_id, follow_merge=False) if flag.household_id else None
    )
    target = None
    if resolution == Flag.Resolution.MERGED:
        if not payload.get("merge_into"):
            raise ApiError(
                "validation_error", "Choose the house to merge into.", {"fields": {"merge_into": "Required."}}
            )
        target = lock_household(ctx.event, payload["merge_into"])
    person_house = flag.person.household if flag.person_id and flag.person else None
    require_not_own(ctx.staff, household, target, person_house)
    if flag.type == Flag.Type.LARGE_SIZE and ctx.event.is_locked and not acts_as_admin(ctx.staff):
        raise ApiError("locked_after_handout", "Basket sizes are locked now that handout has started.")

    # Record the decision first, so the effects below never overwrite who made it.
    flag.status = Flag.Status.RESOLVED
    flag.resolution = resolution
    flag.reason = reason
    flag.resolved_by = ctx.staff
    flag.resolved_at = now()
    flag.save()

    touched: list[Household] = []
    to_emit: list[Flag] = []
    moved_person: Person | None = None
    if flag.type == Flag.Type.LARGE_SIZE and household is not None:
        touched.append(
            _set_basket_size(
                ctx,
                household,
                Household.BasketSize.LARGE
                if resolution == Flag.Resolution.CONFIRMED
                else Household.BasketSize.STANDARD,
                reason,
            )
        )
    elif resolution == Flag.Resolution.MERGED and target is not None:
        if household is not None:
            if household.id == target.id:
                raise ApiError("validation_error", "A house cannot be merged into itself.")
            houses, merged_flags = merge_households(ctx, household, target, reason)
            touched += houses
            to_emit += merged_flags
        elif flag.person_id:
            moved_person = Person.objects.select_for_update().get(id=flag.person_id)
            moved_person.household = target
            moved_person.save(update_fields=["household", "updated_at"])
            touched.append(target)

    if household is not None and household not in touched:
        touched.append(household)
    for house in touched:
        house.refresh_from_db()
        recompute(house)
        if house.merged_into_id is None:
            suggest_large(ctx, house)

    audit(
        ctx.event,
        "flag.resolve",
        table="flag",
        record_id=flag.id,
        staff=ctx.staff,
        device=ctx.device,
        before={"type": flag.type, "status": Flag.Status.OPEN},
        after={"resolution": resolution, "merge_into": str(target.id) if target else None},
        reason=reason,
    )
    emit_flag(flag)
    for other in to_emit:
        emit_flag(other)
    if moved_person is not None:
        emit_person(moved_person)
    for house in touched:
        emit_household(house)
    return {"flag": flag_payload(flag), "households": [household_payload(h) for h in touched]}


def merge_households(
    ctx: Ctx, source: Household, target: Household, reason: str
) -> tuple[list[Household], list[Flag]]:
    """Join two houses that are really one. The old row keeps its key, so its phone still finds the family."""
    if source.merged_into_id or target.merged_into_id:
        raise ApiError("validation_error", "One of these houses has already been merged.")
    require_not_own(ctx.staff, source, target)
    before = {"source": snapshot(source), "target": snapshot(target)}
    Person.objects.filter(household=source).update(household=target, updated_at=now())

    from apps.handout.models import Conflict, Handout

    source_live = Handout.objects.filter(household=source, voided_at__isnull=True).first()
    target_live = Handout.objects.filter(household=target, voided_at__isnull=True).first()
    if source_live and not target_live:
        source_live.household = target
        source_live.save(update_fields=["household", "updated_at"])
        target.collected_at = source_live.handed_at_device
    elif source_live and target_live:
        # The family collected twice before anyone noticed: the administrator checks it.
        Conflict.objects.create(
            event=ctx.event,
            household=target,
            winning_handout=target_live,
            losing_action_id=source_live.id,
            losing_device=source_live.device,
            losing_staff=source_live.staff,
            losing_time=source_live.handed_at_device,
        )

    closed_flags = []
    for flag in source.flags.filter(status=Flag.Status.OPEN):
        auto_resolve(flag, f"Merged into {target.display_name}'s house.")
        closed_flags.append(flag)
    Household.objects.filter(shares_phone_with=source).update(shares_phone_with=target)
    from apps.accounts.models import Staff

    Staff.objects.filter(own_household=source).update(own_household=target)
    source.merged_into = target
    source.save(update_fields=["merged_into", "updated_at"])
    if target.basket_size != Household.BasketSize.LARGE and source.basket_size == Household.BasketSize.LARGE:
        target.basket_size = Household.BasketSize.LARGE
        target.size_confirmed_by = source.size_confirmed_by
    target.save()
    recompute(source)
    recompute(target)
    audit(
        ctx.event,
        "household.merge",
        table="household",
        record_id=target.id,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after={"source": snapshot(source), "target": snapshot(target)},
        reason=reason,
    )
    return [target, source], closed_flags


def _set_basket_size(ctx: Ctx, household: Household, size: str, reason: str) -> Household:
    if household.status == Household.Status.RED:
        raise ApiError("already_collected", "This house has already collected.")
    before = snapshot(household)
    household.basket_size = size
    household.size_confirmed_by = ctx.staff
    household.save(update_fields=["basket_size", "size_confirmed_by", "updated_at"])
    for flag in household.flags.filter(type=Flag.Type.LARGE_SIZE, status=Flag.Status.OPEN):
        flag.status = Flag.Status.RESOLVED
        flag.resolution = (
            Flag.Resolution.CONFIRMED if size == Household.BasketSize.LARGE else Flag.Resolution.REJECTED
        )
        flag.reason = reason
        flag.resolved_by = ctx.staff
        flag.resolved_at = now()
        flag.save()
        emit_flag(flag)
    audit(
        ctx.event,
        "household.confirm_size",
        table="household",
        record_id=household.id,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after=snapshot(household),
        reason=reason,
    )
    return household


@transaction.atomic
def confirm_size(ctx: Ctx, payload: dict) -> dict:
    """A named deacon confirms a large basket (or sets it back to standard). Locked once handout starts."""
    require_deacon(ctx.staff)
    reason = require_reason(payload.get("reason"))
    household = lock_household(ctx.event, payload.get("household_id"))
    require_not_own(ctx.staff, household)
    if ctx.event.is_locked and not acts_as_admin(ctx.staff):
        raise ApiError("locked_after_handout", "Basket sizes are locked now that handout has started.")
    size = payload.get("basket_size", Household.BasketSize.LARGE)
    if size not in Household.BasketSize.values:
        raise ApiError("validation_error", "Basket size must be standard or large.")
    _set_basket_size(ctx, household, size, reason)
    recompute(household)
    emit_household(household)
    return {"household": household_payload(household)}


@transaction.atomic
def apply_cutoff(ctx: Ctx) -> int:
    """The cut-off changed before handout: refresh large suggestions on every house. Returns houses changed."""
    changed = 0
    cutoff = ctx.event.setting("large_cutoff")
    houses = Household.objects.select_for_update().filter(event=ctx.event, merged_into__isnull=True)
    for household in houses:
        before = (
            household.basket_size,
            household.flags.filter(type=Flag.Type.LARGE_SIZE, status="open").count(),
        )
        if household.basket_size == Household.BasketSize.LARGE and household.size < cutoff:
            household.basket_size = Household.BasketSize.STANDARD
            household.size_confirmed_by = None
            household.save(update_fields=["basket_size", "size_confirmed_by", "updated_at"])
        flag = suggest_large(ctx, household)
        after = (
            household.basket_size,
            household.flags.filter(type=Flag.Type.LARGE_SIZE, status="open").count(),
        )
        if before != after:
            changed += 1
            if flag is not None:
                emit_flag(flag)
            emit_household(household)
    return changed


# ----------------------------------------------------------------------------- search


def search(event, query: str, limit: int = 20) -> list[Household]:
    """Online search by phone number (any part) or name (fuzzy)."""
    text = (query or "").strip()
    digits = "".join(ch for ch in text if ch.isdigit())
    houses = Household.objects.filter(event=event).select_related("device").prefetch_related("people")
    if len(digits) >= 3 and len(digits) >= len(text.replace(" ", "")) - 1:
        national_digits = digits[1:] if digits.startswith("0") else digits
        national_digits = national_digits[3:] if national_digits.startswith("254") else national_digits
        found = []
        for house in houses:
            keys = [house.key] + [p.phone for p in house.people.all() if p.phone]
            if any(national_digits in key or key.endswith(digits) for key in keys) or digits in house.key:
                found.append(house)
            if len(found) >= limit:
                break
        return found
    if text.upper() == text and is_church_id(text.upper()):
        return list(houses.filter(key=text.upper()))
    ids = matching.search_people(event, text, limit)
    by_id = {h.id: h for h in houses.filter(id__in=ids)}
    return [by_id[i] for i in ids if i in by_id]
