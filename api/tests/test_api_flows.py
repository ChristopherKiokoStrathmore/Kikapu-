"""HTTP flows for the admin and review screens, and the per-role projection of every entity."""

import pytest

from apps.core.events import emit_event
from apps.core.uuid7 import uuid7
from apps.guests.models import Guest
from apps.guests.services import register_guest
from apps.handout.models import Conflict
from apps.handout.services import hand_out, void
from apps.registry.services import add_person
from apps.sync.projection import project

from .conftest import action

pytestmark = pytest.mark.django_db


def test_admin_lists_and_settles_conflicts(api, register, ctx):
    hid = register("Mary Wanjiru")["household"]["id"]
    hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    hand_out(ctx("lorry2", action_id=uuid7()), {"household_id": hid})
    admin = api("admin")
    listed = admin.get("/api/v1/conflicts?status=open").json()["conflicts"]
    assert len(listed) == 1
    assert listed[0]["winning"]["device"] == "Lorry 1"
    assert listed[0]["losing"]["device"] == "Lorry 2"
    url = f"/api/v1/conflicts/{listed[0]['id']}/resolve"
    assert admin.post(url, {"reason": ""}, format="json").status_code == 400
    assert admin.post(url, {"reason": "Lorry 2 kept the basket back"}, format="json").status_code == 200
    assert Conflict.objects.get().status == "resolved"
    assert admin.post(url, {"reason": "Again"}, format="json").json()["error"]["code"] == "already_resolved"


def test_void_through_the_api(api, register, ctx):
    hid = register("Mary Wanjiru")["household"]["id"]
    result = hand_out(ctx("lorry", action_id=uuid7()), {"household_id": hid})
    url = f"/api/v1/handouts/{result.body['handout']['id']}/void"
    assert api("lorry").post(url, {"reason": "x"}, format="json").status_code == 403
    response = api("admin").post(url, {"reason": "Morning test"}, format="json")
    assert response.status_code == 200
    assert response.json()["handout"]["voided_at"] is not None


def test_guest_pack_by_guest_id_and_void_lets_them_collect_again(ctx):
    guest_id = str(uuid7())
    register_guest(ctx("gate"), {"id": guest_id, "slip_number": 8, "name": "Ann Akinyi", "area": "Mwiki"})
    first = hand_out(ctx("lorry", action_id=uuid7()), {"guest_id": guest_id})
    assert first.status == 201
    assert Guest.objects.get(id=guest_id).served_at is not None
    void(ctx("admin"), {"handout_id": first.body["handout"]["id"], "reason": "Wrong slip"})
    assert Guest.objects.get(id=guest_id).served_at is None
    assert hand_out(ctx("lorry", action_id=uuid7()), {"guest_id": guest_id}).status == 201


def test_handout_needs_a_target_and_paper_reports_unknown_houses(ctx):
    from apps.core.errors import ApiError
    from apps.handout.services import paper_catchup

    with pytest.raises(ApiError) as exc:
        hand_out(ctx("lorry", action_id=uuid7()), {})
    assert exc.value.code == "validation_error"
    result = paper_catchup(ctx("admin", action_id=uuid7()), {"ticks": [{"household_id": str(uuid7())}]})
    assert result.body["ticks"][0]["status"] == "rejected"
    with pytest.raises(ApiError):
        paper_catchup(ctx("admin", action_id=uuid7()), {"ticks": []})


def test_review_list_flag_resolve_and_confirm_size_over_http(api, register):
    church = register("Esther Otieno", key_type="church_id", key="D1-777")
    deacon = api("deacon")
    groups = deacon.get("/api/v1/review").json()["groups"]
    assert "church_id" in groups
    assert api("lorry").get("/api/v1/review").json()["error"]["code"] == "not_named_deacon"
    flag_id = church["flags"][0]["id"]
    response = deacon.post(
        f"/api/v1/flags/{flag_id}/resolve", {"resolution": "vouched", "reason": "Known"}, format="json"
    )
    assert response.status_code == 200
    assert response.json()["households"][0]["status"] == "green"
    big = register("Mary Kamau", "John Kamau", "Kevin Kamau", "Grace Kamau", "Faith Kamau", "David Kamau")
    url = f"/api/v1/households/{big['household']['id']}/confirm-size"
    assert api("desk").post(url, {"basket_size": "large", "reason": "Six"}, format="json").status_code == 403
    assert (
        deacon.post(url, {"basket_size": "large", "reason": "Six"}, format="json").json()["household"][
            "basket_size"
        ]
        == "large"
    )
    detail = api("lorry").get(f"/api/v1/households/{big['household']['id']}").json()["household"]
    assert detail["key"].startswith("*****")


def test_admin_board_has_houses_ink_and_flags_gate_board_does_not(api, register, delivered):
    delivered(100)
    register("Mary Wanjiru")
    admin_board = api("admin").get("/api/v1/board").json()["board"]
    assert admin_board["households"]["registered"] == 1
    assert admin_board["ink"]["vials"] >= 6
    gate_board = api("gate").get("/api/v1/board").json()["board"]
    assert "positions" not in gate_board and "households" not in gate_board


def test_projection_of_every_entity_per_role(event, staff, ctx, register):
    youth = add_person(
        ctx("desk"),
        {
            "id": str(uuid7()),
            "full_name": "Kevin Otieno",
            "kind": "youth",
            "parent1_name": "Esther Otieno",
            "parent1_phone": "0712345678",
        },
    )["person"]
    assert project("person", youth, staff["desk"], event)["parent1_phone"] == "+254712345678"
    assert "parent1_phone" not in project("person", youth, staff["lorry"], event)
    assert project("person", youth, staff["gate"], event) is None

    guest = register_guest(
        ctx("gate"),
        {
            "id": str(uuid7()),
            "slip_number": 3,
            "name": "Ann Akinyi",
            "area": "Mwiki",
            "phone": "0722000111",
            "sms_consent": True,
        },
    )["guest"]
    assert project("guest", guest, staff["gate"], event)["phone"] == "+254722000111"
    assert "phone" not in project("guest", guest, staff["lorry"], event)
    assert project("guest", guest, staff["desk"], event) is None

    emit_event(event)
    from apps.core.models import ChangeLog

    payload = ChangeLog.objects.filter(entity="event").last().payload
    assert "sms_template" in project("event", payload, staff["admin"], event)["settings"]
    assert "sms_template" not in project("event", payload, staff["desk"], event)["settings"]
    assert project("conflict", {"id": "x"}, staff["lorry"], event) is None
    assert project("stock", {"items": []}, staff["lorry"], event) == {"items": []}
    assert project("stock", {"items": []}, staff["desk"], event) is None
    assert project("flag", {"id": "f"}, staff["deacon2"], event) == {"id": "f"}  # gate login, named deacon
    assert project("flag", {"id": "f"}, staff["gate"], event) is None
    assert project("guest", {"id": "g"}, staff["gate"], event, op="delete") == {"id": "g"}


def test_gate_feed_gets_guests_and_the_lorry_gets_them_without_phones(api, ctx):
    gate = api("gate")
    payload = {
        "id": str(uuid7()),
        "slip_number": 21,
        "name": "Ann Akinyi",
        "area": "Mwiki",
        "phone": "0722000111",
        "sms_consent": True,
    }
    results = gate.post(
        "/api/v1/actions", {"actions": [action("guest.create", payload)]}, format="json"
    ).json()
    assert results["results"][0]["status"] == "applied"
    gate_guest = next(c for c in gate.get("/api/v1/sync?since=0").json()["changes"] if c["entity"] == "guest")
    assert gate_guest["data"]["phone"] == "+254722000111"
    lorry_guest = next(
        c for c in api("lorry").get("/api/v1/sync?since=0").json()["changes"] if c["entity"] == "guest"
    )
    assert "phone" not in lorry_guest["data"]


def test_online_guest_endpoint_and_settings_endpoint(api):
    gate = api("gate")
    response = gate.post(
        "/api/v1/guests",
        {"id": str(uuid7()), "slip_number": 30, "name": "Ann Akinyi", "area": "Mwiki"},
        format="json",
    )
    assert response.status_code == 201
    admin = api("admin")
    response = admin.patch("/api/v1/event/settings", {"settings": {"warn_minutes": 15}}, format="json")
    assert response.json()["event"]["settings"]["warn_minutes"] == 15
    response = admin.post("/api/v1/event/phase", {"phase": 2}, format="json")
    assert response.json()["event"]["phase"] == 2
    assert admin.get("/api/v1/audit").json()["rows"][0]["action"] == "event.phase"


def test_device_and_staff_admin(api, staff, devices):
    admin = api("admin")
    api("desk")
    rows = admin.get("/api/v1/devices").json()["devices"]
    assert next(r for r in rows if r["label"] == "Desk 1")["claimed"] is True
    response = admin.post(
        f"/api/v1/devices/{devices['Desk 1'].id}/release", {"reason": "Phone swap"}, format="json"
    )
    assert response.status_code == 200
    response = admin.post(f"/api/v1/staff/{staff['desk'].pk}/revoke", {"reason": "Left early"}, format="json")
    assert response.json()["staff"]["code"] == "+254700000101"
    response = admin.post(f"/api/v1/staff/{staff['desk'].pk}/unlock", {}, format="json")
    assert response.status_code == 200
    assert admin.get("/api/v1/staff").status_code == 200
    deacon = api("lorry").get("/api/v1/deacons").json()["deacons"][0]
    assert deacon["name"] in ("John Mutua", "Grace Wambui")
    assert "code" not in deacon  # a staff member's phone number never reaches another phone
