"""Full payloads for the change feed. Per-role masking happens in apps/sync/projection.py."""

from apps.core.changelog import emit
from apps.core.timeutil import iso

from .models import BLOCKING_FLAG_TYPES, Flag, Household, Person

HOUSEHOLD_ROLES = ("desk", "lorry", "admin")
PERSON_ROLES = ("desk", "admin")
FLAG_ROLES = ("desk", "admin", "deacon")  # named deacons get the review list on any login


def person_payload(person: Person) -> dict:
    return {
        "id": str(person.id),
        "household_id": str(person.household_id) if person.household_id else None,
        "full_name": person.full_name,
        "name_norm": person.name_norm,
        "phone": person.phone,
        "kind": person.kind,
        "parent1_name": person.parent1_name,
        "parent2_name": person.parent2_name,
        "parent1_phone": person.parent1_phone,
        "parent2_phone": person.parent2_phone,
        "parents_elsewhere": person.parents_elsewhere,
        "created_at": iso(person.created_at),
        "device_label": person.device.label if person.device_id and person.device else None,
    }


def live_handout_of(household: Household):
    return (
        household.handouts.filter(voided_at__isnull=True)
        .select_related("device", "staff", "vouched_by")
        .first()
    )


def household_payload(household: Household) -> dict:
    people = list(household.people.select_related("device").order_by("created_at"))
    handout = live_handout_of(household)
    open_flags = list(
        household.flags.filter(status=Flag.Status.OPEN).values_list("type", flat=True).order_by("created_at")
    )
    return {
        "id": str(household.id),
        "key": household.key,
        "key_type": household.key_type,
        "status": household.status,
        "basket_size": household.basket_size,
        "size": household.size,
        "size_confirmed": household.size_confirmed_by_id is not None,
        "surname_initial": household.surname_initial,
        "display_name": household.display_name,
        "shares_phone_with": str(household.shares_phone_with_id) if household.shares_phone_with_id else None,
        "merged_into": str(household.merged_into_id) if household.merged_into_id else None,
        "collected_at": iso(household.collected_at),
        "collected": (
            {
                "handout_id": str(handout.id),
                "device": handout.device.label if handout.device else None,
                "staff": handout.staff.display_name if handout.staff else None,
                "at": iso(handout.handed_at_device),
                "vouched_by": handout.vouched_by.display_name if handout.vouched_by else None,
            }
            if handout
            else None
        ),
        "open_flags": open_flags,
        "blocked": any(flag in BLOCKING_FLAG_TYPES for flag in open_flags),
        "registered_at": iso(household.created_at),
        "device_label": household.device.label if household.device_id and household.device else None,
        "people": [person_payload(p) for p in people],
    }


def flag_payload(flag: Flag) -> dict:
    return {
        "id": str(flag.id),
        "type": flag.type,
        "status": flag.status,
        "household_id": str(flag.household_id) if flag.household_id else None,
        "person_id": str(flag.person_id) if flag.person_id else None,
        "household_name": flag.household.display_name if flag.household_id and flag.household else None,
        "person_name": flag.person.full_name if flag.person_id and flag.person else None,
        "details": flag.details,
        "resolution": flag.resolution,
        "reason": flag.reason,
        "resolved_by": flag.resolved_by.display_name if flag.resolved_by_id and flag.resolved_by else None,
        "resolved_at": iso(flag.resolved_at),
        "created_at": iso(flag.created_at),
    }


def emit_household(household: Household) -> None:
    household.refresh_from_db()
    emit(household.event, "household", household.id, household_payload(household), HOUSEHOLD_ROLES)


def emit_person(person: Person) -> None:
    emit(person.event, "person", person.id, person_payload(person), PERSON_ROLES)


def emit_flag(flag: Flag) -> None:
    emit(flag.event, "flag", flag.id, flag_payload(flag), FLAG_ROLES)
