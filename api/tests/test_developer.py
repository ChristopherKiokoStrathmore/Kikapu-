"""The developer role: reads everything the administrator can, changes nothing until editing is unlocked with a
reason, and alone can use /system/. Every permission edge has a test here (docs/decisions.md D65)."""

import json
import uuid

import pytest

from apps.accounts.services import pin_login
from apps.core.errors import ApiError
from apps.core.models import AuditLog

from .factories import PIN

pytestmark = pytest.mark.django_db

ADMIN_READS = [
    "/api/v1/board",
    "/api/v1/audit",
    "/api/v1/event",
    "/api/v1/staff",
    "/api/v1/devices",
    "/api/v1/stock",
]
SYSTEM_GETS = [
    "/api/v1/system/status",
    "/api/v1/system/sessions",
    "/api/v1/system/export/audit.csv",
    "/api/v1/system/export/handouts.csv",
    "/api/v1/system/backup.json",
]


@pytest.mark.parametrize("path", ADMIN_READS)
def test_developer_reads_every_admin_screen(api, path):
    assert api("developer").get(path).status_code == 200


def test_developer_gets_the_admin_copy_of_the_event_with_every_setting(api):
    event = api("developer").get("/api/v1/event").json()["event"]
    assert "sms_template" in event["settings"]  # admin-only setting


def test_developer_sees_full_phone_numbers_like_the_admin(api, register):
    register(phone="0712345678")
    rows = api("developer").get("/api/v1/sync?since=0&limit=500").json()
    houses = [c["data"] for c in rows["changes"] if c["entity"] == "household"]
    assert any(h.get("key") == "+254712345678" for h in houses)


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("patch", "/api/v1/event/settings", {"settings": {"warn_minutes": 12}}),
        ("post", "/api/v1/gate/close", {}),
        ("post", "/api/v1/event/phase", {"phase": 2}),
        ("post", "/api/v1/guests/purge", {"everyone": True, "reason": "test"}),
    ],
)
def test_developer_cannot_change_anything_by_default(api, method, path, body):
    response = getattr(api("developer"), method)(path, body, format="json")
    assert response.status_code == 403
    assert response.json()["error"]["code"] == "role_forbidden"


def test_developer_actions_through_the_outbox_are_refused_by_default(api):
    response = api("developer").post(
        "/api/v1/actions",
        {
            "actions": [
                {
                    "id": str(uuid.uuid4()),
                    "type": "household.create",
                    "payload": {
                        "id": str(uuid.uuid4()),
                        "key_type": "phone",
                        "key": "0712345679",
                        "people": [{"id": str(uuid.uuid4()), "full_name": "Mary Wanjiru", "kind": "adult"}],
                    },
                    "device_time": "2026-12-25T08:00:00+03:00",
                }
            ]
        },
        format="json",
    )
    result = response.json()["results"][0]
    assert result["status"] != "done"


def test_unlock_editing_needs_a_reason_then_allows_changes_and_logs_both(api):
    dev = api("developer")
    refused = dev.post("/api/v1/system/edit-unlock", {}, format="json")
    assert refused.status_code == 400
    opened = dev.post("/api/v1/system/edit-unlock", {"reason": "Fix the warning floor"}, format="json")
    assert opened.status_code == 200 and opened.json()["edit_until"]
    changed = dev.patch("/api/v1/event/settings", {"settings": {"warn_floor": 25}}, format="json")
    assert changed.status_code == 200
    unlock = AuditLog.objects.get(action="developer.edit_unlock")
    assert unlock.reason == "Fix the warning floor"
    assert AuditLog.objects.filter(action="event.settings", actor_staff__role="developer").exists()
    dev.post("/api/v1/system/edit-unlock", {"lock": True}, format="json")
    again = dev.patch("/api/v1/event/settings", {"settings": {"warn_floor": 30}}, format="json")
    assert again.status_code == 403


@pytest.mark.parametrize("path", SYSTEM_GETS)
@pytest.mark.parametrize("who", ["admin", "desk", "lorry", "gate"])
def test_only_the_developer_reaches_system_endpoints(api, who, path):
    response = api(who).get(path)
    assert response.status_code == 403


@pytest.mark.parametrize("path", SYSTEM_GETS)
def test_developer_reaches_every_system_endpoint(api, path):
    assert api("developer").get(path).status_code == 200


@pytest.mark.parametrize("who", ["admin", "desk"])
def test_only_the_developer_uses_system_controls(api, who, devices):
    client = api(who)
    assert client.post("/api/v1/system/edit-unlock", {"reason": "x"}, format="json").status_code == 403
    path = f"/api/v1/system/devices/{devices['Desk 1'].id}/block"
    assert client.post(path, {"reason": "x"}, format="json").status_code == 403


def test_status_reports_checks_counts_and_never_a_secret(api, register):
    register()
    body = api("developer").get("/api/v1/system/status").json()
    assert body["database"]["ok"] is True
    assert body["unapplied_migrations"] == []
    assert body["counts"]["households"] == 1
    assert {c["key"] for c in body["checks"]} >= {"database", "migrations", "stale_devices"}
    text = json.dumps(body)
    assert "pin_hash" not in text and "token" not in text


def test_backup_has_the_event_data_and_no_hashes(api, register):
    register()
    response = api("developer").get("/api/v1/system/backup.json")
    data = response.json()
    assert len(data["registry.household"]) == 1
    assert all("pin_hash" not in row["fields"] for row in data["accounts.staff"])
    assert "accounts.devicesession" not in data
    assert AuditLog.objects.filter(action="exports.backup").exists()


def test_csv_exports_are_logged(api):
    dev = api("developer")
    audit_csv = dev.get("/api/v1/system/export/audit.csv")
    assert audit_csv["Content-Type"].startswith("text/csv")
    assert b"action" in audit_csv.content.splitlines()[0]
    dev.get("/api/v1/system/export/handouts.csv")
    assert AuditLog.objects.filter(action="exports.audit").exists()
    assert AuditLog.objects.filter(action="exports.handouts").exists()


def test_block_ends_sessions_and_stops_the_label_signing_in_until_unblocked(api, staff, devices):
    api("desk")
    dev = api("developer")
    desk = devices["Desk 1"]
    assert dev.post(f"/api/v1/system/devices/{desk.id}/block", {}, format="json").status_code == 400  # reason
    assert (
        dev.post(f"/api/v1/system/devices/{desk.id}/block", {"reason": "Lost"}, format="json").status_code
        == 200
    )
    with pytest.raises(ApiError):
        pin_login(
            {
                "staff_code": staff["desk"].staff_code,
                "pin": PIN,
                "device_id": str(uuid.uuid4()),
                "device_label": "Desk 1",
            }
        )
    dev.post(f"/api/v1/system/devices/{desk.id}/unblock", {"reason": "Found it"}, format="json")
    desk.refresh_from_db()
    assert desk.revoked is False
    assert AuditLog.objects.filter(action="device.block", reason="Lost").exists()
    assert AuditLog.objects.filter(action="device.unblock").exists()


def test_live_sessions_list_and_sign_out(api):
    api("lorry")
    dev = api("developer")
    sessions = dev.get("/api/v1/system/sessions").json()["sessions"]
    lorry = next(s for s in sessions if s["staff"] == "Kevin Otieno")
    assert lorry["device"] == "Lorry 1"
    assert dev.post(f"/api/v1/system/sessions/{lorry['id']}/end", {}, format="json").status_code == 200
    after = dev.get("/api/v1/system/sessions").json()["sessions"]
    assert all(s["staff"] != "Kevin Otieno" for s in after)
    assert AuditLog.objects.filter(action="session.end").exists()


def test_failed_sign_in_is_logged_with_the_phone_label(staff, devices):
    with pytest.raises(ApiError):
        pin_login(
            {
                "staff_code": staff["desk"].staff_code,
                "pin": "0000",
                "device_id": str(uuid.uuid4()),
                "device_label": "Desk 1",
            }
        )
    row = AuditLog.objects.get(action="auth.failed")
    assert row.after["device_label"] == "Desk 1"


def test_audit_filters_by_staff_and_action(api, staff):
    dev = api("developer")
    dev.post("/api/v1/system/edit-unlock", {"reason": "Check"}, format="json")
    rows = dev.get(f"/api/v1/audit?staff={staff['developer'].pk}&action=developer").json()["rows"]
    assert rows and all(r["action"].startswith("developer") for r in rows)
    assert all(r["staff"] == "Joseph Kariuki" for r in rows)
