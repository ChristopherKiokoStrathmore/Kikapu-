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
            {
                "staff_code": "0700000101",
                "pin": "0000",
                "device_id": str(uuid.uuid4()),
                "device_label": "Desk 1",
            },
            content_type="application/json",
        )
        assert response.status_code == 401
        assert response.json()["error"]["details"]["tries_left"] == tries_left
    response = client.post(
        "/api/v1/auth/pin",
        {"staff_code": "0700000101", "pin": "0000", "device_id": str(uuid.uuid4()), "device_label": "Desk 1"},
        content_type="application/json",
    )
    assert response.status_code == 423
    assert response.json()["error"]["code"] == "pin_locked"
    # Even the right PIN is refused while locked.
    response = client.post(
        "/api/v1/auth/pin",
        {"staff_code": "0700000101", "pin": PIN, "device_id": str(uuid.uuid4()), "device_label": "Desk 1"},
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


def test_no_phone_gets_the_key_secret(event, devices, staff):
    """D56: with the secret, a copied lorry phone could recover every member's phone number."""
    assert login(staff["lorry"], label="Lorry 1")["key_secret"] is None
    assert login(staff["desk"], label="Desk 1")["key_secret"] is None


def test_a_token_issued_after_midnight_lasts_until_that_night(event, devices, staff, monkeypatch):
    """00:30 in Nairobi is still yesterday in UTC: the token must not be born expired (it was)."""
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from apps.accounts import services

    nairobi = ZoneInfo("Africa/Nairobi")
    # timezone.now() is UTC: 00:30 in Nairobi on the 25th is 21:30 UTC on the 24th.
    half_past_midnight = datetime(2026, 12, 25, 0, 30, tzinfo=nairobi).astimezone(ZoneInfo("UTC"))
    assert half_past_midnight.date().day == 24
    monkeypatch.setattr(services, "now", lambda: half_past_midnight)
    monkeypatch.setattr("django.utils.timezone.now", lambda: half_past_midnight)
    event.date = half_past_midnight.date()  # the evening before: registration ran late
    event.save(update_fields=["date"])

    result = login(staff["desk"])

    session = DeviceSession.objects.get(device_id=result["device"]["id"], revoked_at__isnull=True)
    assert session.ends_at > half_past_midnight
    assert session.ends_at == datetime(2026, 12, 25, 23, 59, 59, tzinfo=nairobi)


def test_guest_purge_uses_the_local_date(event, monkeypatch):
    from datetime import date, datetime
    from zoneinfo import ZoneInfo

    from apps.core.timeutil import today

    late = datetime(2026, 12, 25, 1, 0, tzinfo=ZoneInfo("Africa/Nairobi")).astimezone(ZoneInfo("UTC"))
    monkeypatch.setattr("django.utils.timezone.now", lambda: late)
    assert today() == date(2026, 12, 25)


@pytest.mark.parametrize("typed", ["0700000101", "+254700000101", "0700 000 101", "254700000101"])
def test_staff_sign_in_with_their_phone_number_in_any_common_format(staff, devices, typed):
    session = pin_login(
        {"staff_code": typed, "pin": PIN, "device_id": str(uuid.uuid4()), "device_label": "Desk 1"}
    )
    assert session["staff"]["code"] == "+254700000101"


def test_a_number_that_is_not_a_phone_is_refused_like_a_wrong_pin(staff, devices):
    from apps.core.errors import ApiError

    with pytest.raises(ApiError) as caught:
        pin_login(
            {"staff_code": "D-01", "pin": PIN, "device_id": str(uuid.uuid4()), "device_label": "Desk 1"}
        )
    assert caught.value.code == "pin_invalid"
    assert caught.value.message == "That phone number or PIN is not right."


def test_create_staff_needs_a_valid_phone_number(event):
    from django.core.management import CommandError, call_command

    from apps.accounts.models import Staff

    with pytest.raises(CommandError, match="not a valid mobile number"):
        call_command("create_staff", phone="12345", name="Mary Wanjiru", role="desk", pin="1234")
    call_command("create_staff", phone="0712 345 678", name="Mary Wanjiru", role="desk", pin="1234")
    assert Staff.objects.get(display_name="Mary Wanjiru").staff_code == "+254712345678"
