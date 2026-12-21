"""/actions (idempotent outbox) and /sync (the per-role change feed)."""

import uuid
from datetime import timedelta

import pytest

from apps.core.models import ChangeLog
from apps.core.timeutil import now
from apps.core.uuid7 import uuid7
from apps.handout.models import Handout
from apps.sync.models import ClientAction

from .conftest import action, next_phone

pytestmark = pytest.mark.django_db


def household_action(name="Mary Wanjiru", phone=None, seq=1, **extra):
    house_id = str(uuid7())
    payload = {
        "id": house_id,
        "key_type": "phone",
        "key": phone or next_phone(),
        "people": [{"id": str(uuid7()), "full_name": name, "kind": "adult"}],
        **extra,
    }
    return house_id, action("household.create", payload, seq=seq)


def post(client, *actions):
    response = client.post("/api/v1/actions", {"actions": list(actions)}, format="json")
    assert response.status_code == 200, response.content
    return response.json()["results"]


def test_actions_apply_in_seq_order_and_replay_verbatim(api):
    desk = api("desk")
    house_id, create = household_action(seq=2)
    person = action(
        "person.add",
        {"id": str(uuid7()), "household_id": house_id, "full_name": "Kevin Wanjiru", "kind": "youth"},
        seq=3,
    )
    first = post(desk, person, create)  # sent out of order; applied by seq
    assert [r["status"] for r in first] == ["applied", "applied"]
    again = post(desk, person, create)
    assert [r["status"] for r in again] == ["applied", "applied"]
    assert all(r["replayed"] for r in again)
    assert ClientAction.objects.count() == 2


def test_a_later_action_on_a_rejected_create_is_depends_on_rejected(api, register):
    desk = api("desk")
    taken = next_phone()
    register("Mary Wanjiru", phone=taken)
    house_id, create = household_action("John Mutua", phone=taken, seq=1)
    person = action(
        "person.add", {"id": str(uuid7()), "household_id": house_id, "full_name": "Kevin Mutua"}, seq=2
    )
    results = post(desk, create, person)
    assert results[0]["status"] == "rejected"
    assert results[0]["error"]["code"] == "key_taken"
    assert results[1]["error"]["code"] == "depends_on_rejected"


def test_one_rejected_action_does_not_block_the_rest(api):
    desk = api("desk")
    bad = action("person.add", {"id": str(uuid7()), "household_id": str(uuid7()), "full_name": "X Y"}, seq=1)
    _, good = household_action(seq=2)
    results = post(desk, bad, good)
    assert results[0]["status"] == "rejected"
    assert results[1]["status"] == "applied"


def test_handout_conflict_comes_back_as_conflict(api, register):
    hid = register("Mary Wanjiru")["household"]["id"]
    lorry1, lorry2 = api("lorry"), api("lorry2")
    ok = post(lorry1, action("handout.create", {"household_id": hid}))
    assert ok[0]["status"] == "applied"
    clash = post(lorry2, action("handout.create", {"household_id": hid}))
    assert clash[0]["status"] == "conflict"
    assert clash[0]["error"]["code"] == "already_collected"
    assert clash[0]["error"]["details"]["device"] == "Lorry 1"


def test_every_action_type_replays(api, register, staff, event):
    """Idempotent replay of every action type."""
    admin, lorry, gate, deacon = api("admin"), api("lorry"), api("gate"), api("deacon")
    church = register("Esther Otieno", key_type="church_id", key="D1-900")
    flag_id = church["flags"][0]["id"]
    big = register("Mary Kamau", "John Kamau", "Kevin Kamau", "Grace Kamau", "Faith Kamau", "David Kamau")
    hid = register("Lucy Barasa")["household"]["id"]
    from apps.stock.models import StockItem

    item = StockItem.objects.filter(event=event).first()
    guest_id = str(uuid7())
    handout_id = uuid7()
    cases = [
        (deacon, action("flag.resolve", {"flag_id": flag_id, "resolution": "vouched", "reason": "Known"})),
        (
            deacon,
            action(
                "household.confirm_size",
                {"household_id": big["household"]["id"], "basket_size": "large", "reason": "Six"},
            ),
        ),
        (lorry, action("handout.create", {"household_id": hid}, action_id=handout_id)),
        (admin, action("handout.void", {"handout_id": str(handout_id), "reason": "Test"})),
        (gate, action("guest.create", {"id": guest_id, "slip_number": 5, "name": "Ann", "area": "Mwiki"})),
        (gate, action("guest.mark_left", {"guest_id": guest_id})),
        (lorry, action("stock.count", {"kind": "hourly", "counts": [{"item_id": item.id, "quantity": 5}]})),
        (admin, action("paper.catchup", {"ticks": [{"household_id": hid}]})),
        (gate, action("gate.close", {})),
    ]
    for client, item_action in cases:
        first = post(client, item_action)[0]
        assert first["status"] == "applied", (item_action["type"], first)
        again = post(client, item_action)[0]
        assert again["status"] == "applied" and again.get("replayed"), item_action["type"]
    assert Handout.objects.filter(household_id=hid, voided_at__isnull=True).count() == 1


def test_staff_must_have_been_signed_in_on_that_phone(api, staff):
    desk = api("desk")
    _, create = household_action()
    create["staff_id"] = str(staff["deacon"].pk)  # never signed in on Desk 1
    result = post(desk, create)[0]
    assert result["error"]["code"] == "staff_mismatch"


def test_actions_saved_before_a_handover_keep_their_author(api, staff):
    first = api("desk", device="Desk 1")
    _, create = household_action()
    create["at"] = (now() - timedelta(seconds=5)).isoformat()
    create["staff_id"] = str(staff["desk"].pk)
    api("deacon", device="Desk 1")  # Mary hands the phone to John; the outbox still holds her action
    second = api("deacon", device="Desk 1")
    result = post(second, create)[0]
    assert result["status"] == "applied"
    assert ClientAction.objects.get().staff_id == staff["desk"].pk
    assert first  # unused


def test_feed_sends_newest_version_only_and_masks_per_role(api, register):
    phone = next_phone()
    hid = register("Mary Wanjiru", phone=phone)["household"]["id"]
    lorry = api("lorry")
    post(lorry, action("handout.create", {"household_id": hid}))
    desk_feed = api("desk").get("/api/v1/sync?since=0").json()
    houses = [c for c in desk_feed["changes"] if c["entity"] == "household"]
    assert len(houses) == 1
    assert houses[0]["data"]["status"] == "red"
    assert houses[0]["data"]["key"].startswith("+2547")
    lorry_house = next(
        c for c in lorry.get("/api/v1/sync?since=0").json()["changes"] if c["entity"] == "household"
    )
    assert lorry_house["data"]["key"] == "*****" + phone[-3:]
    assert "key_hash" in lorry_house["data"]
    assert all("phone" not in p for p in lorry_house["data"]["people"])
    gate_feed = api("gate").get("/api/v1/sync?since=0").json()
    assert not [c for c in gate_feed["changes"] if c["entity"] in ("household", "person")]
    assert "packs_left" in gate_feed["board"]


def test_feed_pages_and_cursor(api, register):
    for _ in range(5):
        register("Mary Wanjiru")
    desk = api("desk")
    seen, since = [], 0
    while True:
        page = desk.get(f"/api/v1/sync?since={since}&limit=2").json()
        seen += page["changes"]
        since = page["cursor"]
        if not page["more"]:
            break
    assert len([c for c in seen if c["entity"] == "household"]) == 5
    assert desk.get(f"/api/v1/sync?since={since}").json()["changes"] == []
    assert desk.get(f"/api/v1/sync?since={since + 1000}").json()["reset"] is True


def test_sync_records_phone_health(api, devices):
    desk = api("desk")
    desk.get("/api/v1/sync?since=0", HTTP_X_OUTBOX_PENDING="7")
    devices["Desk 1"].refresh_from_db()
    assert devices["Desk 1"].outbox_pending == 7
    assert devices["Desk 1"].last_sync_at is not None


def test_changelog_ids_follow_commit_order(register, event):
    register("Mary Wanjiru")
    ids = list(ChangeLog.objects.filter(event=event).values_list("id", flat=True))
    assert ids == sorted(ids)
    assert uuid.UUID(str(event.id))
