"""Practice mode (docs/decisions.md D66).

All practice data lives in a twin event linked to the real one by ``practice_of``. Everything in Kikapu is already
scoped to an event, so practice households, hand-overs and stock can never reach real totals, reports, exports
or the real duplicate check. While ``practice_on`` is set on the real event, every phone's reads and new actions
go to the twin. Each outbox action names the event it was made in, so an action saved before the switch still
lands where it was made.

The audit log is append only, so a twin is never deleted: wiping deletes its data, closes it, and (if practice is
still on) starts a fresh twin. Phones see the new event id on their next sync and clear their copy.
"""

import random
import uuid
from datetime import timedelta
from typing import Any

from django.apps import apps
from django.db import transaction

from .audit import audit
from .context import Ctx
from .errors import ApiError
from .events import emit_event, event_payload
from .models import AuditLog, Event
from .permissions import trusted_internal
from .timeutil import now
from .uuid7 import uuid7

PRACTICE_SUFFIX = " (practice)"


def twin_of(event: Event) -> Event | None:
    """The current practice twin of a real event, if there is one."""
    return (
        Event.objects.filter(practice_of=event)
        .exclude(status=Event.Status.CLOSED)
        .order_by("-created_at")
        .first()
    )


def data_event(event: Event) -> Event:
    """The event that phones read and write right now: the twin in practice mode, otherwise the event itself."""
    if event.practice_on:
        twin = twin_of(event)
        if twin is not None:
            return twin
    return event


def action_event(home: Event, requested: str | None) -> Event | None:
    """The event an outbox batch belongs to. None means it belongs to neither the real event nor its twin."""
    if not requested:
        return data_event(home)
    if requested == str(home.id):
        return home
    twin = Event.objects.filter(practice_of=home, id=_uuid(requested)).first() if _uuid(requested) else None
    if twin is not None and twin.status != Event.Status.CLOSED:
        return twin
    return None


def _uuid(raw: str) -> uuid.UUID | None:
    try:
        return uuid.UUID(raw)
    except ValueError:
        return None


def create_twin(event: Event) -> Event:
    from apps.stock.models import Recipe, StockItem
    from apps.stock.services import seed_defaults

    twin = Event.objects.create(
        name=(event.name + PRACTICE_SUFFIX)[:80],
        date=event.date,
        status=Event.Status.LIVE,
        settings=dict(event.settings or {}),
        practice_of=event,
    )
    items = list(StockItem.objects.filter(event=event))
    if not items:
        seed_defaults(twin)
        return twin
    mapping = {}
    for item in items:
        mapping[item.id] = StockItem.objects.create(
            event=twin, name=item.name, unit=item.unit, sort_order=item.sort_order
        )
    for recipe in Recipe.objects.filter(event=event):
        Recipe.objects.create(
            event=twin, size=recipe.size, item=mapping[recipe.item_id], quantity=recipe.quantity
        )
    return twin


@transaction.atomic
def set_practice(ctx: Ctx, on: bool) -> dict[str, Any]:
    from apps.handout.models import Handout

    event = Event.objects.select_for_update().get(id=ctx.people_event.id)
    if on and not event.practice_on:
        if Handout.objects.filter(event=event, voided_at__isnull=True).exists():
            raise ApiError(
                "practice_refused",
                "Practice can't start once real hand-overs have begun. Use it before the day.",
            )
        if twin_of(event) is None:
            create_twin(event)
    event.practice_on = on
    event.save(update_fields=["practice_on", "updated_at"])
    audit(
        event,
        "practice.on" if on else "practice.off",
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
    )
    emit_event(event)
    current = data_event(event)
    return {"practice_on": event.practice_on, "event": event_payload(current, admin=True)}


def _delete_event_data(twin: Event) -> dict[str, int]:
    """Delete every row that belongs to the twin, except its audit rows (append only) and the event itself."""
    from apps.registry.models import Household

    Household.objects.filter(event=twin).update(merged_into=None, shares_phone_with=None)
    models = [
        m
        for m in apps.get_models()
        if m is not AuditLog and m is not Event and "event" in {f.name for f in m._meta.get_fields()}
    ]
    counts: dict[str, int] = {}
    # Protected foreign keys between these tables mean the order matters: retry until nothing is left.
    for _ in range(len(models) + 1):
        left = False
        for model in models:
            rows = model.objects.filter(event=twin)
            if not rows.exists():
                continue
            try:
                with transaction.atomic():
                    deleted, _detail = rows.delete()
                counts[model._meta.label_lower] = counts.get(model._meta.label_lower, 0) + deleted
            except Exception:
                left = True
        if not left:
            break
    else:
        raise ApiError("wipe_failed", "Some practice data could not be deleted. Nothing real was touched.")
    return counts


@transaction.atomic
def wipe(ctx: Ctx, reason: str) -> dict[str, Any]:
    event = Event.objects.select_for_update().get(id=ctx.people_event.id)
    twin = twin_of(event)
    counts: dict[str, int] = {}
    if twin is not None:
        counts = _delete_event_data(twin)
        twin.status = Event.Status.CLOSED
        twin.save(update_fields=["status", "updated_at"])
        emit_event(twin)
    if event.practice_on:
        create_twin(event)
    audit(
        event,
        "practice.wipe",
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"deleted": counts},
        reason=reason,
    )
    emit_event(event)
    return {"deleted": sum(counts.values()), "practice_on": event.practice_on}


def load_families(ctx: Ctx, households: int = 40, guests: int = 20) -> dict[str, Any]:
    """Fill the practice twin with made-up families, guests and a delivery, as seed_demo does for demos."""
    from apps.core.management.commands.seed_demo import AREAS, FIRST, SURNAMES
    from apps.guests.models import SlipBook
    from apps.guests.services import register_guest
    from apps.registry.models import Household
    from apps.registry.services import create_household
    from apps.stock.models import BasketKind, Recipe, StockItem
    from apps.stock.services import record_counts

    home = ctx.people_event
    if not home.practice_on:
        raise ApiError("practice_off", "Turn practice on first.")
    twin = twin_of(home)
    if twin is None:
        raise ApiError("practice_off", "Turn practice on first.")
    rng = random.Random()
    used: set[str] = set(Household.objects.filter(event=twin).values_list("key", flat=True))

    def phone() -> str:
        while True:
            number = f"+2547000{rng.randint(0, 99999):05d}"
            if number not in used:
                used.add(number)
                return number

    made = 0
    with trusted_internal():
        for _ in range(max(0, min(households, 500))):
            act = Ctx(event=twin, staff=ctx.staff, device=ctx.device, at=now(), home_event=home)
            last = rng.choice(SURNAMES)
            size = rng.choices([1, 2, 3, 4, 5, 6, 7, 8], weights=[6, 10, 14, 18, 16, 12, 9, 6])[0]
            key = phone()
            people = [
                {
                    "id": str(uuid7()),
                    "full_name": f"{rng.choice(FIRST)} {last}",
                    "kind": "adult" if p < 2 else rng.choice(["adult", "youth"]),
                    "phone": key if p == 0 else "",
                }
                for p in range(size)
            ]
            create_household(act, {"id": str(uuid7()), "key_type": "phone", "key": key, "people": people})
            made += 1
        first = (
            SlipBook.objects.filter(event=twin)
            .order_by("-last_number")
            .values_list("last_number", flat=True)
            .first()
            or 0
        ) + 1
        if guests:
            SlipBook.objects.create(
                event=twin, first_number=first, last_number=first + guests + 200, stamped_by="Practice"
            )
            for slip in range(first, first + guests):
                act = Ctx(event=twin, staff=ctx.staff, device=ctx.device, at=now(), home_event=home)
                register_guest(
                    act,
                    {
                        "id": str(uuid.uuid4()),
                        "slip_number": slip,
                        "name": f"{rng.choice(FIRST)} {rng.choice(SURNAMES)}",
                        "area": rng.choice(AREAS),
                        "phone": "",
                        "sms_consent": False,
                    },
                )
        houses = Household.objects.filter(event=twin, merged_into__isnull=True).exclude(size=0)
        large = houses.filter(basket_size="large").count()
        counts = []
        for item in StockItem.objects.filter(event=twin):
            need = 0
            for basket, number in (
                (BasketKind.STANDARD, houses.count()),
                (BasketKind.LARGE, large),
                (BasketKind.GUEST, guests),
            ):
                recipe = Recipe.objects.filter(event=twin, size=basket, item=item).first()
                need += (recipe.quantity if recipe else 0) * number
            counts.append({"item_id": item.id, "quantity": int(need * 1.1) + 10})
        record_counts(
            Ctx(
                event=twin,
                staff=ctx.staff,
                device=ctx.device,
                at=now() - timedelta(minutes=1),
                home_event=home,
            ),
            {"id": str(uuid7()), "kind": "delivery", "counts": counts, "second_signer": "Practice"},
        )
    audit(
        home,
        "practice.load",
        table="event",
        record_id=home.id,
        staff=ctx.staff,
        device=ctx.device,
        after={"households": made, "guests": guests},
    )
    return {"households": made, "guests": guests}
