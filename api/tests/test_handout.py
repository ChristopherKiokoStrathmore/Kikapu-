"""Rule 1: one live handout per household per event. Rule 7 (idempotency) for handouts."""

from datetime import timedelta

import pytest
from django.db import IntegrityError, transaction

from apps.core.audit import audit  # noqa: F401  (imported to make sure the module loads)
from apps.core.errors import ApiError
from apps.core.models import AuditLog, ChangeLog
from apps.core.timeutil import now
from apps.core.uuid7 import uuid7
from apps.handout.models import Conflict, Handout
from apps.handout.services import hand_out, paper_catchup, void
from apps.registry.models import Flag, Household
from apps.stock.services import StockBook

pytestmark = pytest.mark.django_db


def house_id(result) -> str:
    return result["household"]["id"]


def test_handout_turns_the_house_red_and_writes_audit_and_feed(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    result = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    assert result.status == 201
    house = Household.objects.get(id=hid)
    assert house.status == Household.Status.RED
    assert house.collected_at is not None
    assert AuditLog.objects.filter(action="handout.create", record_id=result.body["handout"]["id"]).exists()
    assert ChangeLog.objects.filter(entity="household", entity_id=hid, payload__status="red").exists()


def test_second_claim_is_refused_with_who_where_and_when(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    first = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    second = hand_out(ctx("lorry2", action_id=uuid7()), {"household_id": hid})
    assert second.status == 409
    error = second.body["error"]
    assert error["code"] == "already_collected"
    assert error["details"]["device"] == "Lorry 1"
    assert error["details"]["staff"] == "Kevin Otieno"  # a name, never a phone number
    assert error["details"]["handout_id"] == first.body["handout"]["id"]
    assert "Lorry 1" in error["message"]
    conflict = Conflict.objects.get()
    assert str(conflict.winning_handout_id) == first.body["handout"]["id"]
    assert Handout.objects.filter(household_id=hid, voided_at__isnull=True).count() == 1


def test_replaying_the_same_action_changes_nothing(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    action_id = uuid7()
    first = hand_out(ctx("lorry", action_id=action_id), {"household_id": hid})
    again = hand_out(ctx("lorry", action_id=action_id), {"household_id": hid})
    assert first.status == again.status == 201
    assert again.body["replayed"] is True
    assert Handout.objects.count() == 1
    assert Conflict.objects.count() == 0


def test_replaying_a_refused_action_does_not_add_a_second_conflict(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    losing = uuid7()
    assert hand_out(ctx("lorry2", action_id=losing), {"household_id": hid}).status == 409
    assert hand_out(ctx("lorry2", action_id=losing), {"household_id": hid}).status == 409
    assert Conflict.objects.count() == 1


def test_partial_unique_index_is_the_final_guard(register, ctx, event, devices, staff):
    hid = house_id(register("Mary Wanjiru"))
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    with pytest.raises(IntegrityError), transaction.atomic():
        Handout.objects.create(
            id=uuid7(), event=event, household_id=hid, basket_size="standard", handed_at_device=now()
        )


def test_a_voided_handout_does_not_count(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    first = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    void(ctx("admin"), {"handout_id": first.body["handout"]["id"], "reason": "Morning test"})
    assert Household.objects.get(id=hid).status == Household.Status.GREEN
    again = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    assert again.status == 201
    assert Handout.objects.filter(household_id=hid).count() == 2


def test_void_is_admin_only_and_needs_a_reason(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    first = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    with pytest.raises(ApiError) as exc:
        void(ctx("lorry"), {"handout_id": first.body["handout"]["id"], "reason": "x"})
    assert exc.value.code == "role_forbidden"
    with pytest.raises(ApiError) as exc:
        void(ctx("admin"), {"handout_id": first.body["handout"]["id"], "reason": " "})
    assert exc.value.code == "reason_required"


def test_desk_and_gate_cannot_hand_out(register, ctx):
    hid = house_id(register("Mary Wanjiru"))
    for who in ("desk", "gate"):
        with pytest.raises(ApiError) as exc:
            hand_out(ctx(who, action_id=uuid7()), {"household_id": hid})
        assert exc.value.code == "role_forbidden"


def test_event_must_be_live(register, ctx, event):
    hid = house_id(register("Mary Wanjiru"))
    event.status = "closed"
    event.save()
    with pytest.raises(ApiError) as exc:
        hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    assert exc.value.code == "event_not_live"


def test_orange_house_needs_a_deacon(register, ctx):
    hid = house_id(register("Mary Wanjiru", key_type="church_id", key="D1-001"))
    assert Household.objects.get(id=hid).status == Household.Status.ORANGE
    with pytest.raises(ApiError) as exc:
        hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid, "copy_age_seconds": 5})
    assert exc.value.code == "needs_deacon"
    assert not Handout.objects.exists()


def test_house_flagged_after_the_phones_copy_is_recorded_and_flagged(register, ctx):
    """The lorry phone saw green; the basket has gone. Record it and flag it for the administrator (D36)."""
    from apps.registry.services import raise_flag, recompute

    hid = house_id(register("Mary Wanjiru"))
    house = Household.objects.get(id=hid)
    flag = raise_flag(ctx("desk"), Flag.Type.NEAR_MATCH, household=house, details={"reason": "test"})
    Flag.objects.filter(id=flag.id).update(created_at=now() + timedelta(minutes=2))
    recompute(house)
    assert Household.objects.get(id=hid).status == Household.Status.ORANGE
    # Handed over at +5 minutes from a copy made at +1 minute: the phone showed green.
    at = now() + timedelta(minutes=5)
    result = hand_out(ctx("lorry", action_id=uuid7(), at=at), {"household_id": hid, "copy_age_seconds": 240})
    assert result.status == 201
    assert Flag.objects.filter(household_id=hid, type="offline_conflict", status="open").exists()
    assert Household.objects.get(id=hid).status == Household.Status.RED


def test_vouch_needs_a_named_deacon_and_never_their_own_family(register, ctx, staff):
    hid = house_id(register("Mary Wanjiru"))
    with pytest.raises(ApiError) as exc:
        hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid, "vouched_by": staff["desk"].pk})
    assert exc.value.code == "not_named_deacon"
    staff["deacon"].own_household_id = hid
    staff["deacon"].save()
    with pytest.raises(ApiError) as exc:
        hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid, "vouched_by": staff["deacon"].pk})
    assert exc.value.code == "own_household"
    ok = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid, "vouched_by": staff["deacon2"].pk})
    assert ok.status == 201
    assert ok.body["handout"]["vouched_by"] == "Grace Wambui"


def test_outside_surname_range_warns_but_does_not_block(register, ctx, event):
    event.settings = {"surname_split": [{"device_label": "Lorry 1", "from": "A", "to": "L"}]}
    event.save()
    hid = house_id(register("Mary Wanjiru"))  # W is outside A to L
    result = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    assert result.status == 201
    assert result.body["handout"]["outside_range"] is True


def test_stock_takes_the_recipe_off_once(register, ctx, event, delivered):
    delivered(100)
    hid = house_id(register("Mary Wanjiru"))
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    hand_out(ctx("lorry2", action_id=uuid7()), {"household_id": hid})
    flour = next(p for p in StockBook(event).positions() if p["name"].startswith("Maize"))
    assert flour["used_members"] == 2  # standard recipe: 2 flour
    assert flour["expected_left"] == 98


def test_a_merged_house_resolves_to_the_house_it_joined(register, ctx):
    from apps.registry.services import merge_households

    a = Household.objects.get(id=house_id(register("Mary Wanjiru")))
    b = Household.objects.get(id=house_id(register("John Mutua")))
    with transaction.atomic():
        merge_households(ctx("deacon"), a, b, "Same family")
    result = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": str(a.id)})
    assert result.status == 201
    assert result.body["handout"]["household_id"] == str(b.id)


def test_guest_pack_once_per_slip(event, ctx):
    from apps.guests.services import register_guest

    register_guest(
        ctx("gate"),
        {
            "id": str(uuid7()),
            "slip_number": 7,
            "name": "Ann Akinyi",
            "area": "Mwiki",
            "phone": "",
            "sms_consent": False,
        },
    )
    first = hand_out(ctx("lorry", action_id=uuid7()), {"slip_number": 7})
    second = hand_out(ctx("lorry2", action_id=uuid7()), {"slip_number": 7})
    assert first.status == 201
    assert second.status == 409
    assert second.body["error"]["code"] == "already_collected"


def test_pack_ticked_before_the_registration_arrives_is_linked(event, ctx):
    from apps.guests.models import Guest
    from apps.guests.services import register_guest

    pack = hand_out(ctx("lorry", action_id=uuid7()), {"slip_number": 12})
    assert pack.status == 201
    register_guest(
        ctx("gate"),
        {"id": str(uuid7()), "slip_number": 12, "name": "Ann Akinyi", "area": "Mwiki", "sms_consent": False},
    )
    guest = Guest.objects.get(slip_number=12)
    assert guest.served_at is not None
    assert Handout.objects.get(guest_slip_number=12).guest_id == guest.id


def test_paper_catchup_records_ticks_and_reports_conflicts(register, ctx):
    a = house_id(register("Mary Wanjiru"))
    b = house_id(register("John Mutua"))
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": b})
    result = paper_catchup(
        ctx("admin", action_id=uuid7()), {"ticks": [{"household_id": a}, {"household_id": b}]}
    )
    assert result.body["applied"] == 1
    assert result.body["conflicts"] == 1
    assert Handout.objects.get(household_id=a).source == "paper"
    # Submitting the same catch-up again changes nothing.
    again = paper_catchup(ctx("admin", action_id=uuid7()), {"ticks": [{"household_id": a}]})
    assert again.body["conflicts"] == 1
