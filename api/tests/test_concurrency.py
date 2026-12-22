"""The 20-concurrent-handouts test (brief 6.3). Run it after any change to apps/handout/services.py."""

import threading
import uuid

import pytest
from django.db import connection

from apps.accounts.models import Device, Staff
from apps.core.context import Ctx
from apps.core.timeutil import now
from apps.core.uuid7 import uuid7
from apps.handout.models import Conflict, Handout
from apps.handout.services import hand_out
from apps.stock.services import StockBook

from .factories import DeviceFactory, StaffFactory

THREADS = 20


@pytest.mark.django_db(transaction=True)
def test_twenty_phones_claim_one_household_at_once(event, register, delivered):
    delivered(500)
    hid = register("Mary Wanjiru")["household"]["id"]
    phones = []
    for n in range(THREADS):
        device = DeviceFactory(event=event, label=f"Lorry {n + 10}", short_code=f"Z{n}")
        staff = StaffFactory(event=event, staff_code=f"+25479{n:07d}", role="lorry")
        phones.append((staff.pk, device.pk))

    barrier = threading.Barrier(THREADS)
    statuses: list[int] = []
    errors: list[BaseException] = []
    lock = threading.Lock()

    def claim(staff_id, device_id):
        try:
            staff = Staff.objects.select_related("event").get(pk=staff_id)
            device = Device.objects.get(pk=device_id)
            ctx = Ctx(event=staff.event, staff=staff, device=device, at=now(), action_id=uuid7())
            barrier.wait(timeout=30)
            result = hand_out(ctx, {"household_id": hid})
            with lock:
                statuses.append(result.status)
        except BaseException as exc:  # pragma: no cover - reported below
            with lock:
                errors.append(exc)
        finally:
            connection.close()

    threads = [threading.Thread(target=claim, args=phone) for phone in phones]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(timeout=60)

    assert not errors, errors
    assert sorted(statuses) == [201] + [409] * (THREADS - 1)
    assert Handout.objects.filter(household_id=hid, voided_at__isnull=True).count() == 1
    assert Conflict.objects.filter(household_id=hid).count() == THREADS - 1
    flour = next(p for p in StockBook(event).positions() if p["name"].startswith("Maize"))
    assert flour["used_members"] == 2  # deducted exactly once
    assert uuid.UUID(hid)
