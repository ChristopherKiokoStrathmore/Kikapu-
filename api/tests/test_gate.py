"""Rules 2 and 6 at the gate: slips, packs left against the pen, warn and close."""

import pytest

from apps.core.errors import ApiError
from apps.core.events import set_phase
from apps.core.models import AuditLog
from apps.core.uuid7 import uuid7
from apps.guests.models import Guest, SlipBook
from apps.guests.services import close_gate, gate_figures, mark_left, register_guest, reopen_gate
from apps.handout.services import hand_out

pytestmark = pytest.mark.django_db


def guest(ctx, slip, **extra):
    payload = {
        "id": str(uuid7()),
        "slip_number": slip,
        "name": "Ann Akinyi",
        "area": "Mwiki",
        "phone": "",
        "sms_consent": False,
        **extra,
    }
    return register_guest(ctx("gate"), payload)


def test_slip_numbers_are_unique(ctx):
    guest(ctx, 1)
    with pytest.raises(ApiError) as exc:
        guest(ctx, 1)
    assert exc.value.code == "slip_taken"


def test_slip_must_come_from_a_recorded_book(ctx, event):
    SlipBook.objects.create(event=event, first_number=1, last_number=100, spoiled=[13])
    with pytest.raises(ApiError):
        guest(ctx, 101)
    with pytest.raises(ApiError):
        guest(ctx, 13)
    guest(ctx, 14)


def test_consent_is_asked_when_a_phone_is_given(ctx):
    with pytest.raises(ApiError):
        guest(ctx, 2, phone="0712345678", sms_consent=None)
    result = guest(ctx, 3, phone="0712345678", sms_consent=True)
    assert result["guest"]["sms_consent"] is True
    assert result["guest"]["phone"] == "+254712345678"


def test_audit_row_for_a_guest_holds_no_name_or_phone(ctx):
    guest(ctx, 4, phone="0712345678", sms_consent=True)
    row = AuditLog.objects.get(action="guest.create")
    assert "Ann" not in str(row.after) and "712345678" not in str(row.after)


def test_pen_counts_registered_minus_served_minus_left(ctx, event, delivered):
    delivered(1000)
    for slip in range(1, 6):
        guest(ctx, slip)
    hand_out(ctx("lorry", action_id=uuid7()), {"slip_number": 1})
    mark_left(ctx("gate"), {"guest_id": str(Guest.objects.get(slip_number=2).id)})
    figures = gate_figures(event)
    assert figures["people_in_pen"] == 3
    assert figures["packs_left"] == 1000 - 1


def test_warns_at_the_floor_while_the_rate_is_unknown(ctx, event, delivered):
    delivered(25)  # 25 packs
    for slip in range(1, 7):
        guest(ctx, slip)
    figures = gate_figures(event)
    assert figures["margin"] == 19
    assert figures["gate"] == "warn"


def test_gate_closes_itself_when_packs_reach_the_pen(ctx, event, delivered):
    delivered(3)
    set_phase(ctx("admin"), {"start_handout": True})
    guest(ctx, 1)
    guest(ctx, 2)
    result = guest(ctx, 3)
    assert result["gate_closed"] is True
    event.refresh_from_db()
    assert event.gate_closed_at is not None
    assert event.serving_up_to == 3
    with pytest.raises(ApiError) as exc:
        guest(ctx, 4)
    assert exc.value.code == "gate_closed"
    assert "Serving up to number 3" in exc.value.message


def test_no_auto_close_before_handout_starts(ctx, event, delivered):
    delivered(1)
    assert guest(ctx, 1)["gate_closed"] is False


def test_manual_close_and_reopen_with_a_reason(ctx, event):
    close_gate(ctx("gate"), {})
    with pytest.raises(ApiError) as exc:
        reopen_gate(ctx("gate"), {"reason": "More stock"})
    assert exc.value.code == "role_forbidden"
    with pytest.raises(ApiError) as exc:
        reopen_gate(ctx("admin"), {"reason": ""})
    assert exc.value.code == "reason_required"
    reopen_gate(ctx("admin"), {"reason": "A second lorry arrived"})
    event.refresh_from_db()
    assert event.gate_closed_at is None
    assert AuditLog.objects.filter(action="gate.reopen", reason="A second lorry arrived").exists()


def test_only_gate_and_admin_register_guests(ctx):
    with pytest.raises(ApiError) as exc:
        register_guest(ctx("lorry"), {"id": str(uuid7()), "slip_number": 9, "name": "Ann", "area": "Mwiki"})
    assert exc.value.code == "role_forbidden"
