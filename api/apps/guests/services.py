"""The gate: guest registration with a pre-printed slip, packs left against the pen, and the closing rule.

Guest personal data (name, area, phone) is deleted by purge_guests on delete_after. Audit rows are append only
and can never be purged, so they carry slip numbers and ids only, never a guest's name or phone.
"""

from datetime import date, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Max

from apps.core.audit import audit
from apps.core.changelog import emit
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.events import emit_event, lock_event
from apps.core.locks import lock_slip
from apps.core.models import ChangeLog
from apps.core.permissions import ADMIN, GATE, require_role
from apps.core.refs import missing, parse_uuid, require_live, require_reason
from apps.core.timeutil import clock, iso, now, parse_client_time
from apps.core.timeutil import today as local_today
from apps.registry.normalise import InvalidPhone, clean_display_name, normalise_phone

from .models import Guest, SlipBook

GUEST_ROLES = ("gate", "lorry", "admin")


def guest_payload(guest: Guest) -> dict[str, Any]:
    return {
        "id": str(guest.id),
        "slip_number": guest.slip_number,
        "name": guest.name,
        "area": guest.area,
        "phone": guest.phone,
        "sms_consent": guest.sms_consent,
        "registered_at": iso(guest.registered_at),
        "served_at": iso(guest.served_at),
        "left_at": iso(guest.left_at),
        "device_label": guest.device.label if guest.device_id and guest.device else None,
    }


def emit_guest(guest: Guest) -> None:
    emit(guest.event, "guest", guest.id, guest_payload(guest), GUEST_ROLES)


def check_slip_allowed(event, slip_number: int) -> None:
    """When slip books are recorded, a slip must come from one of them and must not be spoiled."""
    books = list(SlipBook.objects.filter(event=event))
    if not books:
        return
    for book in books:
        if book.first_number <= slip_number <= book.last_number:
            if slip_number in (book.spoiled or []):
                raise ApiError("validation_error", f"Slip {slip_number} was spoiled. Use the next slip.")
            return
    raise ApiError(
        "validation_error", f"Slip {slip_number} is not in a recorded slip book. Check the number."
    )


# ----------------------------------------------------------------------------- the board


def pen_slips(event):
    return Guest.objects.filter(event=event, served_at__isnull=True, left_at__isnull=True)


def gate_figures(event, book=None) -> dict[str, Any]:
    """packs_left beside people_in_pen, the warning and the closing rule (brief 3.7)."""
    from apps.handout.models import Handout
    from apps.stock.services import StockBook

    book = book or StockBook(event)
    positions = book.positions()
    packs_left = book.packs_left(positions)
    registered = Guest.objects.filter(event=event).count()
    served = Handout.objects.filter(
        event=event, basket_size=Handout.Size.GUEST, voided_at__isnull=True
    ).count()
    left = Guest.objects.filter(event=event, left_at__isnull=False, served_at__isnull=True).count()
    pen = max(0, registered - served - left)
    rate = book.guest_rate_per_min(10)
    warn_minutes = int(event.setting("warn_minutes"))
    threshold = rate * warn_minutes if rate > 0 else float(event.setting("warn_floor"))
    margin = packs_left - pen
    stock_known = book.stock_ready
    if event.gate_closed_at is not None:
        state = "closed"
    elif stock_known and margin <= threshold:
        state = "warn"
    else:
        state = "open"
    return {
        "packs_left": packs_left,
        "people_in_pen": pen,
        "registered": registered,
        "served": served,
        "left": left,
        "serve_rate_per_min": round(rate, 2),
        "warn_threshold": round(threshold, 1),
        "margin": margin,
        "stock_known": stock_known,
        "close_now": stock_known and packs_left <= pen,
        "gate": state,
        "gate_closed_at": iso(event.gate_closed_at),
        "serving_up_to": event.serving_up_to,
        "highest_slip": Guest.objects.filter(event=event).aggregate(m=Max("slip_number"))["m"],
        "positions": positions,
    }


def _serving_up_to(event) -> int | None:
    top = pen_slips(event).aggregate(m=Max("slip_number"))["m"]
    if top is None:
        top = Guest.objects.filter(event=event).aggregate(m=Max("slip_number"))["m"]
    return top


def _close(ctx: Ctx, event, *, action: str, reason: str = "") -> None:
    event.gate_closed_at = now()
    event.serving_up_to = _serving_up_to(event)
    event.save(update_fields=["gate_closed_at", "serving_up_to", "updated_at"])
    audit(
        event,
        action,
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"gate_closed_at": iso(event.gate_closed_at), "serving_up_to": event.serving_up_to},
        reason=reason,
    )


def maybe_auto_close(ctx: Ctx, event) -> bool:
    """D27: close by itself when packs left are at or below the pen, once handout has started and the
    delivery is entered. With close_rule "manual" the warning still shows but a person closes the gate."""
    if event.gate_closed_at is not None or event.handout_started_at is None:
        return False
    if event.setting("close_rule") != "packs_le_pen":
        return False
    figures = gate_figures(event)
    if not figures["stock_known"] or not figures["close_now"]:
        return False
    _close(ctx, event, action="gate.auto_close", reason="Packs left reached the number of people waiting.")
    return True


# ----------------------------------------------------------------------------- registration


def _text(value: Any, field: str, max_length: int, message: str) -> str:
    text = clean_display_name(value)
    if not text:
        raise ApiError("validation_error", message, {"fields": {field: "Required."}})
    if len(text) > max_length:
        raise ApiError(
            "validation_error", f"Keep it under {max_length} characters.", {"fields": {field: "Too long."}}
        )
    return text


@transaction.atomic
def register_guest(ctx: Ctx, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, GATE, ADMIN)
    require_live(ctx.event)
    guest_id = parse_uuid(payload.get("id"), "id")
    existing = Guest.objects.filter(id=guest_id).first()
    if existing is not None:
        return {"guest": guest_payload(existing), "replayed": True}
    try:
        slip = int(str(payload.get("slip_number")))
    except (TypeError, ValueError):
        raise ApiError(
            "validation_error", "Type the number on the slip.", {"fields": {"slip_number": "Required."}}
        ) from None
    if slip <= 0 or slip > 1_000_000:
        raise ApiError("validation_error", "Slip numbers are whole numbers above 0.")
    name = _text(payload.get("name"), "name", 120, "Type the guest's name.")
    area = _text(payload.get("area"), "area", 80, "Type where the guest lives.")
    phone = ""
    if str(payload.get("phone") or "").strip():
        try:
            phone = normalise_phone(payload.get("phone"))
        except InvalidPhone as exc:
            raise ApiError("validation_error", str(exc), {"fields": {"phone": str(exc)}}) from None
    consent = payload.get("sms_consent")
    if phone and not isinstance(consent, bool):
        raise ApiError("validation_error", "Ask: can we text you about our services? Yes or no.")
    registered_at = parse_client_time(payload.get("registered_at"), ctx.at)

    event = lock_event(ctx.event)  # serialises registrations with the closing rule
    if event.gate_closed_at is not None and registered_at >= event.gate_closed_at:
        raise ApiError(
            "gate_closed",
            f"The outside desk closed at {clock(event.gate_closed_at)}. Serving up to number {event.serving_up_to}.",
            {"gate_closed_at": iso(event.gate_closed_at), "serving_up_to": event.serving_up_to},
        )
    check_slip_allowed(event, slip)
    lock_slip(slip)
    taken = Guest.objects.select_related("device").filter(event=event, slip_number=slip).first()
    if taken is not None:
        raise ApiError(
            "slip_taken",
            f"Slip {slip} is already used. Check the number on the slip.",
            {
                "slip_number": slip,
                "device": taken.device.label if taken.device else None,
                "at": iso(taken.registered_at),
            },
        )
    retention = int(event.setting("guest_retention_days"))
    guest = Guest.objects.create(
        id=guest_id,
        event=event,
        slip_number=slip,
        name=name,
        area=area,
        phone=phone,
        sms_consent=bool(consent) and bool(phone),
        registered_at=registered_at,
        registered_by=ctx.staff,
        device=ctx.device,
        delete_after=event.date + timedelta(days=retention),
    )
    # A pack ticked by slip number before this registration reached the server.
    from apps.handout.models import Handout

    pack = Handout.objects.filter(
        event=event, guest_slip_number=slip, guest__isnull=True, voided_at__isnull=True
    ).first()
    if pack is not None:
        pack.guest = guest
        pack.save(update_fields=["guest", "updated_at"])
        guest.served_at = pack.handed_at_device
        guest.save(update_fields=["served_at", "updated_at"])
    audit(
        event,
        "guest.create",
        table="guest",
        record_id=guest.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"slip_number": slip, "has_phone": bool(phone), "sms_consent": guest.sms_consent},
    )
    ctx.event = event
    closed = maybe_auto_close(ctx, event)
    emit_guest(guest)
    if closed:
        emit_event(event)
    return {"guest": guest_payload(guest), "gate_closed": closed, "serving_up_to": event.serving_up_to}


@transaction.atomic
def mark_left(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """guest.mark_left: a guest who went home without a pack is no longer counted in the pen."""
    require_role(ctx.staff, GATE, ADMIN)
    guest_id = parse_uuid(payload.get("guest_id"), "guest_id")
    guest = Guest.objects.select_for_update().filter(event=ctx.event, id=guest_id).first()
    if guest is None:
        raise missing(guest_id, "guest")
    if guest.served_at is not None:
        raise ApiError(
            "already_collected", "This guest has already had a pack.", {"slip_number": guest.slip_number}
        )
    if guest.left_at is None:
        guest.left_at = parse_client_time(payload.get("left_at"), ctx.at)
        guest.save(update_fields=["left_at", "updated_at"])
        audit(
            ctx.event,
            "guest.left",
            table="guest",
            record_id=guest.id,
            staff=ctx.staff,
            device=ctx.device,
            after={"slip_number": guest.slip_number},
        )
        emit_guest(guest)
    return {"guest": guest_payload(guest)}


@transaction.atomic
def close_gate(ctx: Ctx, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, GATE, ADMIN)
    event = lock_event(ctx.event)
    if event.gate_closed_at is None:
        _close(ctx, event, action="gate.close", reason=str(payload.get("reason") or "").strip())
        emit_event(event)
    return {"gate_closed_at": iso(event.gate_closed_at), "serving_up_to": event.serving_up_to}


@transaction.atomic
def reopen_gate(ctx: Ctx, payload: dict) -> dict[str, Any]:
    require_role(ctx.staff, ADMIN)
    reason = require_reason(payload.get("reason"))
    event = lock_event(ctx.event)
    if event.gate_closed_at is not None:
        before = {"gate_closed_at": iso(event.gate_closed_at), "serving_up_to": event.serving_up_to}
        event.gate_closed_at = None
        event.serving_up_to = None
        event.save(update_fields=["gate_closed_at", "serving_up_to", "updated_at"])
        audit(
            event,
            "gate.reopen",
            table="event",
            record_id=event.id,
            staff=ctx.staff,
            device=ctx.device,
            before=before,
            after={"gate_closed_at": None},
            reason=reason,
        )
        emit_event(event)
    return {"gate_closed_at": None, "serving_up_to": None}


@transaction.atomic
def purge_guests(event, *, staff=None, device=None, today: date | None = None, everyone: bool = False) -> int:
    """Delete guests past delete_after (or all of them), with their feed rows and stored action results.

    Handouts keep their slip number; texts keep their status but lose the phone number.
    """
    from apps.sms.models import SmsOutbox
    from apps.sync.models import ClientAction

    today = today or local_today()
    guests = Guest.objects.filter(event=event)
    if not everyone:
        guests = guests.filter(delete_after__lte=today)
    ids = [str(pk) for pk in guests.values_list("id", flat=True)]
    if not ids:
        return 0
    SmsOutbox.objects.filter(guest_id__in=ids).update(phone="", guest=None)
    ChangeLog.objects.filter(event=event, entity="guest", entity_id__in=ids).delete()
    ClientAction.objects.filter(entity_id__in=ids).delete()
    count = guests.count()
    guests.delete()
    audit(
        event,
        "guests.purge",
        table="guest",
        record_id=event.id,
        staff=staff,
        device=device,
        after={"deleted": count, "everyone": everyone, "on_or_before": today.isoformat()},
    )
    for guest_id in ids:
        emit(event, "guest", guest_id, {"id": guest_id}, GUEST_ROLES, op=ChangeLog.Op.DELETE)
    return count
