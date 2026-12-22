import uuid
from datetime import datetime, timedelta

import pytest
from rest_framework.test import APIClient

from apps.accounts.services import pin_login
from apps.core.context import Ctx
from apps.core.timeutil import now
from apps.core.uuid7 import uuid7
from apps.registry.services import create_household
from apps.stock.services import record_counts, seed_defaults

from .factories import PIN, DeviceFactory, EventFactory, StaffFactory

DEVICE_LABELS = {
    "Desk 1": "D1",
    "Desk 2": "D2",
    "Lorry 1": "L1",
    "Lorry 2": "L2",
    "Gate 1": "G1",
    "Admin 1": "A1",
    "Dev 1": "V1",
}


@pytest.fixture
def event(db):
    ev = EventFactory()
    seed_defaults(ev)
    return ev


@pytest.fixture
def devices(event):
    return {
        label: DeviceFactory(event=event, label=label, short_code=code)
        for label, code in DEVICE_LABELS.items()
    }


@pytest.fixture
def staff(event):
    return {
        "desk": StaffFactory(
            event=event, staff_code="+254700000101", display_name="Mary Wanjiru", role="desk"
        ),
        "deacon": StaffFactory(
            event=event,
            staff_code="+254700000102",
            display_name="John Mutua",
            role="desk",
            is_named_deacon=True,
        ),
        "deacon2": StaffFactory(
            event=event,
            staff_code="+254700000302",
            display_name="Grace Wambui",
            role="gate",
            is_named_deacon=True,
        ),
        "lorry": StaffFactory(
            event=event, staff_code="+254700000201", display_name="Kevin Otieno", role="lorry"
        ),
        "lorry2": StaffFactory(
            event=event, staff_code="+254700000202", display_name="Peter Kamau", role="lorry"
        ),
        "gate": StaffFactory(
            event=event, staff_code="+254700000301", display_name="Faith Achieng", role="gate"
        ),
        "admin": StaffFactory(
            event=event, staff_code="+254700000401", display_name="Samuel Mutua", role="admin"
        ),
        "developer": StaffFactory(
            event=event, staff_code="+254700000501", display_name="Joseph Kariuki", role="developer"
        ),
    }


DEFAULT_DEVICE = {
    "desk": "Desk 1",
    "deacon": "Desk 2",
    "deacon2": "Gate 1",
    "lorry": "Lorry 1",
    "lorry2": "Lorry 2",
    "gate": "Gate 1",
    "admin": "Admin 1",
    "developer": "Dev 1",
}


@pytest.fixture
def ctx(event, staff, devices):
    """ctx("lorry") gives a service context for that person on their usual phone."""

    def build(who: str, *, device: str | None = None, at: datetime | None = None, action_id=None) -> Ctx:
        return Ctx(
            event=event,
            staff=staff[who],
            device=devices[device or DEFAULT_DEVICE[who]],
            at=at or now(),
            action_id=action_id,
        )

    return build


_phone_counter = iter(range(1_000_000, 9_999_999, 7))


def next_phone() -> str:
    """Test numbers end in a check digit, so no two differ by one digit (that would be flagged as a typo)."""
    body = f"{next(_phone_counter):07d}"
    return f"07{body}{sum(int(d) for d in body) % 10}"


@pytest.fixture
def register(ctx):
    """register("Mary Wanjiru", "Kevin Wanjiru") registers a house; returns the service result."""

    def build(
        *names: str,
        phone: str | None = None,
        key_type: str = "phone",
        key: str | None = None,
        who: str = "desk",
        kinds: list[str] | None = None,
        **extra,
    ):
        people = [
            {"id": str(uuid7()), "full_name": name, "kind": (kinds[i] if kinds else "adult")}
            for i, name in enumerate(names or ("Mary Wanjiru",))
        ]
        payload = {
            "id": str(uuid7()),
            "key_type": key_type,
            "key": key or (phone or next_phone()),
            "people": people,
            **extra,
        }
        return create_household(ctx(who), payload)

    return build


@pytest.fixture
def delivered(event, ctx):
    """Record a delivery of `quantity` of every item."""

    def build(quantity: int = 1000):
        from apps.stock.models import StockItem

        counts = [
            {"item_id": item.id, "quantity": quantity} for item in StockItem.objects.filter(event=event)
        ]
        return record_counts(
            ctx("admin", at=now() - timedelta(hours=1)),
            {"id": str(uuid7()), "kind": "delivery", "counts": counts},
        )

    return build


@pytest.fixture
def api(staff, devices):
    """api("lorry") gives an APIClient signed in as that person on their usual phone."""
    installs: dict[str, str] = {}

    def build(who: str, *, device: str | None = None) -> APIClient:
        label = device or DEFAULT_DEVICE[who]
        install = installs.setdefault(label, str(uuid.uuid4()))
        session = pin_login(
            {"staff_code": staff[who].staff_code, "pin": PIN, "device_id": install, "device_label": label}
        )
        client = APIClient()
        client.credentials(
            HTTP_AUTHORIZATION=f"Bearer {session['token']}",
            HTTP_X_DEVICE_ID=session["device"]["id"],
            HTTP_X_APP_VERSION="1.0.0",
        )
        client.session_data = session  # type: ignore[attr-defined]
        return client

    return build


def action(
    kind: str, payload: dict, *, seq: int = 1, at: str | None = None, action_id=None, staff_id=None
) -> dict:
    out = {"id": str(action_id or uuid7()), "seq": seq, "type": kind, "payload": payload}
    if at:
        out["at"] = at
    if staff_id:
        out["staff_id"] = str(staff_id)
    return out
