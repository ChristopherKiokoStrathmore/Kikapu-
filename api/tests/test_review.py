"""Rule 4: only named deacons and Admin resolve flags, merge or confirm large, never for their own household.
Rule 5: the cut-off locks when handout starts."""

import pytest

from apps.core.errors import ApiError
from apps.core.events import set_phase, update_settings
from apps.core.models import AuditLog
from apps.core.uuid7 import uuid7
from apps.handout.services import hand_out
from apps.registry.models import Flag, Household, Person
from apps.registry.services import confirm_size, resolve_flag

pytestmark = pytest.mark.django_db

FAMILY = [
    "Mary Kamau",
    "John Kamau",
    "Kevin Kamau",
    "Grace Kamau",
    "Faith Kamau",
    "David Kamau",
    "Esther Kamau",
    "Brian Kamau",
]


def open_flag(result, flag_type):
    return next(f for f in result["flags"] if f["type"] == flag_type)


def test_plain_desk_cannot_resolve(register, ctx):
    flag = open_flag(register("Mary Wanjiru", key_type="church_id", key="D1-001"), "church_id")
    with pytest.raises(ApiError) as exc:
        resolve_flag(ctx("desk"), {"flag_id": flag["id"], "resolution": "vouched", "reason": "Known family"})
    assert exc.value.code == "not_named_deacon"


def test_deacon_vouches_with_a_reason_and_the_house_turns_green(register, ctx):
    result = register("Mary Wanjiru", key_type="church_id", key="D1-001")
    flag = open_flag(result, "church_id")
    with pytest.raises(ApiError) as exc:
        resolve_flag(ctx("deacon"), {"flag_id": flag["id"], "resolution": "vouched", "reason": ""})
    assert exc.value.code == "reason_required"
    resolve_flag(ctx("deacon"), {"flag_id": flag["id"], "resolution": "vouched", "reason": "Known family"})
    assert Household.objects.get(id=result["household"]["id"]).status == "green"
    log = AuditLog.objects.get(action="flag.resolve")
    assert log.reason == "Known family"
    assert log.actor_staff.staff_code == "+254700000102"


def test_deacon_cannot_approve_own_family(register, ctx, staff):
    result = register("Mary Wanjiru", key_type="church_id", key="D1-001")
    staff["deacon"].own_household_id = result["household"]["id"]
    staff["deacon"].save()
    with pytest.raises(ApiError) as exc:
        resolve_flag(
            ctx("deacon"),
            {"flag_id": open_flag(result, "church_id")["id"], "resolution": "vouched", "reason": "My family"},
        )
    assert exc.value.code == "own_household"
    assert "own family" in exc.value.message


def test_second_deacon_gets_already_resolved(register, ctx):
    flag = open_flag(register("Mary Wanjiru", key_type="church_id", key="D1-001"), "church_id")
    resolve_flag(ctx("deacon"), {"flag_id": flag["id"], "resolution": "vouched", "reason": "Known"})
    with pytest.raises(ApiError) as exc:
        resolve_flag(ctx("deacon2"), {"flag_id": flag["id"], "resolution": "vouched", "reason": "Known"})
    assert exc.value.code == "already_resolved"


def test_merge_moves_people_and_keeps_the_old_key(register, ctx):
    a = register("Kevin Otieno Ouma")
    b = register("Kevin Ouma Otieno", "Esther Otieno")
    flag = open_flag(b, "possible_duplicate")
    resolve_flag(
        ctx("deacon"),
        {
            "flag_id": flag["id"],
            "resolution": "merged",
            "reason": "Same family",
            "merge_into": a["household"]["id"],
        },
    )
    source = Household.objects.get(id=b["household"]["id"])
    target = Household.objects.get(id=a["household"]["id"])
    assert source.merged_into_id == target.id
    assert target.size == 3
    assert Person.objects.filter(household=source).count() == 0
    assert AuditLog.objects.filter(action="household.merge").exists()


def test_merging_two_collected_houses_records_a_conflict(register, ctx):
    from apps.handout.models import Conflict

    a = register("Kevin Otieno Ouma")
    b = register("Kevin Ouma Otieno")
    flag = open_flag(b, "possible_duplicate")
    resolve_flag(
        ctx("deacon"), {"flag_id": flag["id"], "resolution": "rejected", "reason": "Different people"}
    )
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": a["household"]["id"]})
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": b["household"]["id"]})
    from django.db import transaction

    from apps.registry.services import merge_households

    with transaction.atomic():
        merge_households(
            ctx("admin"),
            Household.objects.get(id=b["household"]["id"]),
            Household.objects.get(id=a["household"]["id"]),
            "Found later",
        )
    assert Conflict.objects.count() == 1


def test_confirm_large_then_locked_after_handout(register, ctx, event):
    result = register(*FAMILY[:7])
    hid = result["household"]["id"]
    confirm_size(ctx("deacon"), {"household_id": hid, "basket_size": "large", "reason": "Seven at home"})
    house = Household.objects.get(id=hid)
    assert house.basket_size == "large"
    assert not Flag.objects.filter(household=house, type="large_size", status="open").exists()
    set_phase(ctx("admin"), {"start_handout": True})
    event.refresh_from_db()
    with pytest.raises(ApiError) as exc:
        confirm_size(
            ctx("deacon", at=None), {"household_id": hid, "basket_size": "standard", "reason": "Fewer"}
        )
    assert exc.value.code == "locked_after_handout"


def test_cutoff_locks_after_handout_unless_admin_gives_a_reason(ctx, event):
    set_phase(ctx("admin"), {"start_handout": True})
    with pytest.raises(ApiError) as exc:
        update_settings(ctx("admin"), {"settings": {"large_cutoff": 7}})
    assert exc.value.code == "locked_after_handout"
    update_settings(ctx("admin"), {"settings": {"large_cutoff": 7}, "reason": "Stock short"})
    event.refresh_from_db()
    assert event.setting("large_cutoff") == 7
    assert AuditLog.objects.filter(action="event.settings", reason="Stock short").exists()


def test_cutoff_change_before_handout_refreshes_suggestions(register, ctx):
    result = register(*FAMILY[:5])
    assert "large_size" not in {f["type"] for f in result["flags"]}
    update_settings(ctx("admin"), {"settings": {"large_cutoff": 5}})
    assert Flag.objects.filter(
        household_id=result["household"]["id"], type="large_size", status="open"
    ).exists()


def test_settings_are_validated(ctx):
    with pytest.raises(ApiError) as exc:
        update_settings(ctx("admin"), {"settings": {"large_cutoff": "many", "nonsense": 1}})
    assert exc.value.code == "validation_error"
    assert set(exc.value.details["fields"]) == {"large_cutoff", "nonsense"}
