"""Part 4: staff managed in the app, default PIN 1234 and a forced change at first sign-in."""

import json
import uuid

import pytest
from django.core.management import call_command
from rest_framework.test import APIClient

from apps.accounts.models import Staff
from apps.accounts.services import pin_login
from apps.core.models import AuditLog

pytestmark = pytest.mark.django_db

NEW = {"phone": "0712 555 001", "name": "Grace Njeri", "role": "desk", "is_named_deacon": False}


def signed_in(phone: str, pin: str, label: str = "Desk 2") -> APIClient:
    session = pin_login(
        {"staff_code": phone, "pin": pin, "device_id": str(uuid.uuid4()), "device_label": label}
    )
    client = APIClient()
    client.credentials(HTTP_AUTHORIZATION=f"Bearer {session['token']}")
    return client


@pytest.mark.parametrize("who", ["admin", "developer"])
def test_admin_and_developer_create_edit_deactivate_reactivate_and_reset(api, who):
    client = api(who)
    made = client.post("/api/v1/staff", NEW, format="json")
    assert made.status_code == 201, made.json()
    sid = made.json()["staff"]["id"]
    person = Staff.objects.get(pk=sid)
    assert person.staff_code == "+254712555001"
    assert person.must_change_pin and person.check_pin("1234")

    edited = client.post(f"/api/v1/staff/{sid}", {"role": "gate", "is_named_deacon": True}, format="json")
    assert edited.json()["staff"]["role"] == "gate"
    assert (
        client.post(f"/api/v1/staff/{sid}/revoke", {"reason": "Left early"}, format="json").status_code == 200
    )
    assert Staff.objects.get(pk=sid).active is False
    assert client.post(f"/api/v1/staff/{sid}/reactivate", {}, format="json").status_code == 200
    person.refresh_from_db()
    person.set_pin("4826")
    person.must_change_pin = False
    person.save()
    assert client.post(f"/api/v1/staff/{sid}/reset-pin", {}, format="json").status_code == 200
    person.refresh_from_db()
    assert person.must_change_pin and person.check_pin("1234")
    listed = {row["id"]: row for row in client.get("/api/v1/staff").json()["staff"]}
    assert listed[sid]["code"] == "+254712555001" and "last_sign_in" in listed[sid]


@pytest.mark.parametrize("who", ["desk", "gate", "lorry"])
def test_other_roles_cannot_manage_staff(api, staff, who):
    client = api(who)
    target = staff["admin"].pk
    assert client.post("/api/v1/staff", NEW, format="json").status_code == 403
    assert client.post(f"/api/v1/staff/{target}", {"name": "X Y"}, format="json").status_code == 403
    assert client.post(f"/api/v1/staff/{target}/revoke", {"reason": "x"}, format="json").status_code == 403
    assert client.post(f"/api/v1/staff/{target}/reactivate", {}, format="json").status_code == 403
    assert client.post(f"/api/v1/staff/{target}/reset-pin", {}, format="json").status_code == 403


def test_invalid_or_used_phone_is_refused(api, staff):
    client = api("admin")
    assert client.post("/api/v1/staff", {**NEW, "phone": "12345"}, format="json").status_code == 400
    used = {**NEW, "phone": staff["desk"].staff_code}
    assert client.post("/api/v1/staff", used, format="json").json()["error"]["code"] == "staff_exists"


def test_must_change_pin_blocks_every_other_call_until_changed(api):
    api("admin").post("/api/v1/staff", NEW, format="json")
    client = signed_in("0712555001", "1234")
    for path in ("/api/v1/event", "/api/v1/sync?since=0", "/api/v1/board", "/api/v1/deacons"):
        response = client.get(path)
        assert response.status_code == 403 and response.json()["error"]["code"] == "pin_change_required"
    assert client.post("/api/v1/actions", {"actions": []}, format="json").status_code == 403
    changed = client.post("/api/v1/auth/pin/change", {"old_pin": "1234", "new_pin": "4826"}, format="json")
    assert changed.status_code == 200 and changed.json()["staff"]["must_change_pin"] is False
    assert client.get("/api/v1/event").status_code == 200


@pytest.mark.parametrize("pin", ["1234", "0000", "1111", "5001", "12", "1234567", "12a4"])
def test_weak_pins_are_refused(api, pin):
    api("admin").post("/api/v1/staff", NEW, format="json")
    client = signed_in("0712555001", "1234")
    response = client.post("/api/v1/auth/pin/change", {"old_pin": "1234", "new_pin": pin}, format="json")
    assert response.status_code == 400 and response.json()["error"]["code"] == "pin_weak"
    assert Staff.objects.get(staff_code="+254712555001").must_change_pin


def test_wrong_current_pin_counts_towards_lockout(api):
    api("admin").post("/api/v1/staff", NEW, format="json")
    client = signed_in("0712555001", "1234")
    response = client.post("/api/v1/auth/pin/change", {"old_pin": "9999", "new_pin": "4826"}, format="json")
    assert response.json()["error"]["code"] == "pin_invalid"
    assert Staff.objects.get(staff_code="+254712555001").failed_tries == 1


def test_default_pin_still_locks_after_five_wrong_tries(api):
    from apps.core.errors import ApiError

    api("admin").post("/api/v1/staff", NEW, format="json")
    for _ in range(5):
        with pytest.raises(ApiError):
            pin_login(
                {
                    "staff_code": "0712555001",
                    "pin": "0001",
                    "device_id": str(uuid.uuid4()),
                    "device_label": "Desk 2",
                }
            )
    with pytest.raises(ApiError) as caught:
        pin_login(
            {
                "staff_code": "0712555001",
                "pin": "1234",
                "device_id": str(uuid.uuid4()),
                "device_label": "Desk 2",
            }
        )
    assert caught.value.code == "pin_locked"


def test_audit_entries_are_written_and_never_hold_a_pin(api):
    admin = api("developer")
    sid = admin.post("/api/v1/staff", NEW, format="json").json()["staff"]["id"]
    admin.post(f"/api/v1/staff/{sid}", {"name": "Grace W Njeri"}, format="json")
    admin.post(f"/api/v1/staff/{sid}/reset-pin", {}, format="json")
    signed_in("0712555001", "1234").post(
        "/api/v1/auth/pin/change", {"old_pin": "1234", "new_pin": "4826"}, format="json"
    )
    rows = AuditLog.objects.filter(table="staff", record_id=str(sid))
    actions = set(rows.values_list("action", flat=True))
    assert {"staff.create", "staff.update", "staff.pin_reset", "staff.pin_change"} <= actions
    edit = rows.get(action="staff.update")
    assert edit.before["name"] == "Grace Njeri" and edit.after["name"] == "Grace W Njeri"
    assert edit.device_id is not None and edit.actor_staff_id is not None
    for row in rows:
        text = json.dumps([row.before, row.after]).lower()
        assert "1234" not in text and "4826" not in text and "pin_hash" not in text and "pbkdf2" not in text


def test_create_staff_default_pin(event, capsys):
    call_command("create_staff", phone="0712555009", name="Peter Kamau", role="gate", default_pin=True)
    person = Staff.objects.get(staff_code="+254712555009")
    assert person.must_change_pin and person.check_pin("1234")
    assert "PIN 1234, must change at first sign-in" in capsys.readouterr().out
