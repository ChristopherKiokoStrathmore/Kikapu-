"""Every endpoint for every role: allowed, or 403 (brief 16)."""

import pytest

pytestmark = pytest.mark.django_db

ROLES = ("desk", "lorry", "gate", "admin")

# (method, path, roles allowed past the role check)
MATRIX = [
    ("get", "/api/v1/event", ROLES),
    ("get", "/api/v1/sync?since=0", ROLES),
    ("get", "/api/v1/households/search?q=mary", ROLES),
    ("get", "/api/v1/deacons", ROLES),
    ("get", "/api/v1/stock", ("lorry", "admin")),
    ("get", "/api/v1/board", ("gate", "admin")),
    ("get", "/api/v1/ink", ("admin",)),
    ("get", "/api/v1/event/preview?cutoff=6", ("admin",)),
    ("get", "/api/v1/conflicts", ("admin",)),
    ("get", "/api/v1/devices", ("admin",)),
    ("get", "/api/v1/staff", ("admin",)),
    ("get", "/api/v1/audit", ("admin",)),
    ("get", "/api/v1/reports/summary", ("admin",)),
    ("get", "/api/v1/sms/outbox", ("admin",)),
    ("patch", "/api/v1/event/settings", ("admin",)),
    ("post", "/api/v1/event/phase", ("admin",)),
    ("post", "/api/v1/gate/close", ("gate", "admin")),
    ("post", "/api/v1/gate/reopen", ("admin",)),
    ("post", "/api/v1/guests/purge", ("admin",)),
    ("post", "/api/v1/sms/outbox/build", ("admin",)),
]


@pytest.mark.parametrize(("method", "path", "allowed"), MATRIX)
def test_role_matrix(api, method, path, allowed):
    for role in ROLES:
        client = api(role)
        body = {"settings": {"warn_minutes": 12}} if "settings" in path else {"reason": "Test"}
        response = getattr(client, method)(path, body, format="json") if method != "get" else client.get(path)
        if role in allowed:
            assert response.status_code != 403, (role, path, response.content)
        else:
            assert response.status_code == 403, (role, path, response.status_code)
            assert response.json()["error"]["code"] == "role_forbidden"


def test_no_token_is_401_with_the_envelope(client):
    response = client.get("/api/v1/event")
    assert response.status_code == 401
    assert response.json()["error"]["code"] == "token_invalid"


def test_healthz_needs_no_sign_in(client):
    response = client.get("/api/v1/healthz")
    assert response.status_code == 200
    assert response.json()["database"] == "ok"


def test_unknown_path_uses_the_envelope(client):
    response = client.get("/api/v1/nothing-here")
    assert response.status_code == 404
    assert response.json()["error"]["code"] == "not_found"


def test_search_masks_phones_for_the_lorry(api, register):
    register("Mary Wanjiru", phone="0712345678")
    desk = api("desk").get("/api/v1/households/search?q=345678").json()["results"][0]
    lorry = api("lorry").get("/api/v1/households/search?q=345678").json()["results"][0]
    assert desk["key"] == "+254712345678"
    assert lorry["key"] == "*****678"
