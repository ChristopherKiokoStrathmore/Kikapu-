"""Rule 9: no text without consent; texts only after the day. Guest data is deleted on delete_after."""

from datetime import timedelta

import pytest

from apps.core.errors import ApiError
from apps.core.models import AuditLog, ChangeLog
from apps.core.uuid7 import uuid7
from apps.guests.models import Guest
from apps.guests.services import purge_guests, register_guest
from apps.handout.models import Handout
from apps.handout.services import hand_out
from apps.sms.models import SmsOutbox
from apps.sms.services import build_outbox, send_outbox

pytestmark = pytest.mark.django_db


@pytest.fixture
def guests(ctx):
    register_guest(
        ctx("gate"),
        {
            "id": str(uuid7()),
            "slip_number": 1,
            "name": "Ann Akinyi",
            "area": "Mwiki",
            "phone": "0722000111",
            "sms_consent": True,
        },
    )
    register_guest(
        ctx("gate"),
        {
            "id": str(uuid7()),
            "slip_number": 2,
            "name": "Rose Nekesa",
            "area": "Mwiki",
            "phone": "0722000222",
            "sms_consent": False,
        },
    )
    register_guest(
        ctx("gate"), {"id": str(uuid7()), "slip_number": 3, "name": "Paul Wekesa", "area": "Mwiki"}
    )


class FakeSms:
    def __init__(self):
        self.sent = []

    def send(self, message, recipients, **kwargs):
        self.sent.append((message, recipients))
        return {
            "SMSMessageData": {
                "Recipients": [
                    {"number": n, "status": "Success", "messageId": f"ATX-{i}"}
                    for i, n in enumerate(recipients)
                ]
            }
        }


def test_texts_are_refused_while_the_event_is_live(event, guests):
    with pytest.raises(ApiError) as exc:
        build_outbox(event)
    assert exc.value.code == "event_live"


def test_only_consenting_guests_are_texted(event, guests):
    event.status = "closed"
    event.save()
    built = build_outbox(event)
    assert built["queued"] == 1
    assert send_outbox(event, dry_run=True)["would_send"] == 1
    fake = FakeSms()
    result = send_outbox(event, dry_run=False, client=fake)
    assert result["sent"] == 1
    assert fake.sent[0][1] == ["+254722000111"]
    assert SmsOutbox.objects.get().provider_id == "ATX-0"
    assert build_outbox(event)["queued"] == 0  # one text per guest


def test_consent_withdrawn_before_sending_is_respected(event, guests):
    event.status = "closed"
    event.save()
    build_outbox(event)
    Guest.objects.filter(slip_number=1).update(sms_consent=False)
    fake = FakeSms()
    result = send_outbox(event, dry_run=False, client=fake)
    assert result["sent"] == 0 and fake.sent == []


def test_purge_deletes_guests_their_feed_rows_and_keeps_counts(event, ctx, guests):
    hand_out(ctx("lorry", action_id=uuid7()), {"slip_number": 1})
    later = event.date + timedelta(days=31)
    assert purge_guests(event, today=event.date) == 0
    assert purge_guests(event, today=later) == 3
    assert not Guest.objects.exists()
    assert not ChangeLog.objects.filter(entity="guest", op="upsert").exists()
    assert Handout.objects.get(basket_size="guest").guest_slip_number == 1
    assert AuditLog.objects.filter(action="guests.purge").exists()
