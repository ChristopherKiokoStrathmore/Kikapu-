import uuid
from datetime import timedelta

import pytest

from apps.accounts.models import DeviceSession
from apps.accounts.services import pin_login
from apps.core.timeutil import now

from .factories import PIN

pytestmark = pytest.mark.django_db


def login(staff, label="Desk 1", pin=PIN, install=None):
    return pin_login(
        {
            "staff_code": staff.staff_code,
            "pin": pin,
            "device_id": install or str(uuid.uuid4()),
            "device_label": label,
        }
    )


def test_login_returns_token_staff_device_and_church_id_counter(staff, devices):
    session = login(staff["desk"])
    assert len(session["token"]) >= 40
    assert session["staff"]["role"] == "desk"
    assert session["device"] == {"id": str(devices["Desk 1"].id), "label": "Desk 1", "short_code": "D1"}
    assert session["church_id_next"] == 1
    stored = DeviceSession.objects.get()
    assert stored.token_hash != session["token"]  # only the hash is stored


def test_wrong_pin_counts_down_then_locks_for_15_minutes(staff, devices, client):
    for tries_left in (4, 3, 2, 1):
        response = client.post(
            "/api/v1/auth/pin",
            {"staff_code": "D-01", "pin": "0000", "device_id": str(uuid.uuid4()), "device_label": "Desk 1"},
            content_type="application/json",
        )
        assert response.status_code == 401
        assert response.json()["error"]["details"]["tries_left"] == tries_left
    response = client.post(
        "/api/v1/auth/pin",
        {"staff_code": "D-01", "pin": "0000", "device_id": str(uuid.uuid4()), "device_label": "Desk 1"},
        content_type="application/json",
    )
    assert response.status_code == 423
    assert response.json()["error"]["code"] == "pin_locked"
    # Even the right PIN is refused while locked.
    response = client.post(
        "/api/v1/auth/pin",
        {"staff_code": "D-01", "pin": PIN, "device_id": str(uuid.uuid4()), "device_label": "Desk 1"},
        content_type="application/json",
    )
    assert response.status_code == 423
    staff["desk"].refresh_from_db()
    assert staff["desk"].locked_until > now() + timedelta(minutes=14)


def test_a_label_belongs_to_one_phone(staff, devices):
    from apps.core.errors import ApiError

    login(staff["desk"], install="11111111-1111-4111-8111-111111111111")
    with pytest.raises(ApiError) as exc:
        login(staff["deacon"], install="22222222-2222-4222-8222-222222222222")
    assert exc.value.code == "device_taken"
    with pytest.raises(ApiError) as exc:
        login(staff["deacon"], label="Desk 99")
    assert exc.value.code == "device_unknown"


def test_token_must_match_its_phone_and_revocation_ends_it(api, client, devices):
    lorry = api("lorry")
    assert lorry.get("/api/v1/event").status_code == 200
    lorry.credentials(
        HTTP_AUTHORIZATION=lorry._credentials["HTTP_AUTHORIZATION"],
        HTTP_X_DEVICE_ID=str(devices["Desk 1"].id),
    )
    assert lorry.get("/api/v1/event").status_code == 401


def test_admin_revokes_a_device(api, devices):
    lorry = api("lorry")
    admin = api("admin")
    response = admin.post(
        f"/api/v1/devices/{devices['Lorry 1'].id}/revoke", {"reason": "Lost phone"}, format="json"
    )
    assert response.status_code == 200
    assert lorry.get("/api/v1/event").status_code == 401


def test_expired_token_is_refused(api):
    desk = api("desk")
    DeviceSession.objects.update(ends_at=now() - timedelta(seconds=1))
    response = desk.get("/api/v1/event")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "token_expired"


def test_old_app_gets_426(api, event):
    desk = api("desk")
    event.settings = {"min_app_version": "1.4.0"}
    event.save()
    response = desk.get("/api/v1/event", HTTP_X_APP_VERSION="1.3.9")
    assert response.status_code == 426
    assert response.json()["error"]["code"] == "app_too_old"


def test_every_response_has_server_time(api):
    assert "server_time" in api("desk").get("/api/v1/event").json()


def test_only_lorry_and_admin_get_the_key_secret(event, devices, staff):
    from apps.registry.normalise import key_hash

    lorry = login(staff["lorry"], label="Lorry 1")
    desk = login(staff["desk"], label="Desk 1")
    assert desk["key_secret"] is None
    assert key_hash(lorry["key_secret"], "+254712345678") == key_hash(event.hash_secret, "+254712345678")

