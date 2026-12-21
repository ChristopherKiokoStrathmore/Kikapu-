"""Stock arithmetic (brief 4.6 and 3.6). Nothing at the lorry is counted by hand: each handout takes its
recipe off the stock, and the hourly count shows any gap with the time the numbers were last in line."""

import math
from collections import defaultdict
from datetime import datetime, timedelta
from typing import Any

from django.db import transaction
from django.db.models import Count

from apps.core.audit import audit
from apps.core.changelog import emit
from apps.core.context import Ctx
from apps.core.errors import ApiError
from apps.core.permissions import ADMIN, LORRY, require_role
from apps.core.refs import parse_uuid
from apps.core.timeutil import iso, now, parse_client_time
from apps.core.uuid7 import derived_uuid

from .models import BasketKind, Recipe, StockCount, StockItem

DEFAULT_ITEMS: list[tuple[str, str, int, int, int]] = [
    # name, unit, standard, large, guest (brief 3.4)
    ("Maize flour 2 kg", "bag", 2, 3, 1),
    ("Rice 1 kg", "bag", 2, 3, 1),
    ("Cooking oil 1 L", "bottle", 1, 2, 1),
    ("Sugar 1 kg", "bag", 1, 2, 1),
]
STOCK_ROLES = ("desk", "lorry", "admin")
MEMBER_SIZES = (BasketKind.STANDARD, BasketKind.LARGE)


def seed_defaults(event) -> None:
    if StockItem.objects.filter(event=event).exists():
        return
    for order, (name, unit, standard, large, guest) in enumerate(DEFAULT_ITEMS):
        item = StockItem.objects.create(event=event, name=name, unit=unit, sort_order=order)
        for size, quantity in (
            (BasketKind.STANDARD, standard),
            (BasketKind.LARGE, large),
            (BasketKind.GUEST, guest),
        ):
            Recipe.objects.create(event=event, size=size, item=item, quantity=quantity)


def recipe_table(event) -> dict[str, dict[int, int]]:
    table: dict[str, dict[int, int]] = {size: {} for size in BasketKind.values}
    for size, item_id, quantity in Recipe.objects.filter(event=event).values_list(
        "size", "item_id", "quantity"
    ):
        table[size][item_id] = quantity
    return table


def stock_payload(event) -> dict[str, Any]:
    table = recipe_table(event)
    return {
        "items": [
            {
                "id": item.id,
                "name": item.name,
                "unit": item.unit,
                "sort_order": item.sort_order,
                "recipe": {size: table[size].get(item.id, 0) for size in BasketKind.values},
            }
            for item in StockItem.objects.filter(event=event)
        ]
    }


def emit_stock(event) -> None:
    emit(event, "stock", event.id, stock_payload(event), STOCK_ROLES)


def ink_vials(people_to_ink: int, fingers_per_vial: int, desks: int) -> int:
    """vials = ceil(people_to_ink / fingers_per_vial) x 2 + desks (brief 4.8). 1,500 people, 2 desks: 8."""
    if people_to_ink <= 0:
        return desks
    return math.ceil(people_to_ink / fingers_per_vial) * 2 + desks


def packs_from(available: dict[int, int], guest_recipe: dict[int, int]) -> int:
    """packs_left = min over items of floor(item available / item per guest pack)."""
    per_item = [available.get(item_id, 0) // qty for item_id, qty in guest_recipe.items() if qty > 0]
    return max(0, min(per_item)) if per_item else 0


class StockBook:
    """Loads the live handouts and counts once, then answers every stock question for the board."""

    def __init__(self, event):
        from apps.handout.models import Handout

        self.event = event
        self.recipes = recipe_table(event)
        self.items = list(StockItem.objects.filter(event=event))
        self.handouts: list[tuple[str, datetime]] = list(
            Handout.objects.filter(event=event, voided_at__isnull=True).values_list(
                "basket_size", "handed_at_device"
            )
        )
        counts = list(
            StockCount.objects.filter(event=event)
            .order_by("counted_at")
            .values_list("item_id", "quantity", "kind", "counted_at")
        )
        self.deliveries = [(i, q, t) for i, q, k, t in counts if k == StockCount.Kind.DELIVERY]
        self.hourly = [(i, q, t) for i, q, k, t in counts if k == StockCount.Kind.HOURLY]

    @property
    def stock_ready(self) -> bool:
        return bool(self.deliveries)

    def usage(self, item_id: int, *, start=None, end=None, sizes=None) -> int:
        total = 0
        for size, at in self.handouts:
            if sizes is not None and size not in sizes:
                continue
            if start is not None and at <= start:
                continue
            if end is not None and at > end:
                continue
            total += self.recipes.get(size, {}).get(item_id, 0)
        return total

    def delivered(self, item_id: int, *, start=None, end=None) -> int:
        return sum(
            q
            for i, q, t in self.deliveries
            if i == item_id and (start is None or t > start) and (end is None or t <= end)
        )

    def member_reservation(self) -> dict[int, int]:
        """Recipes still owed to member houses that have not collected: members come first."""
        from apps.registry.models import Household

        reserved: dict[int, int] = defaultdict(int)
        rows = (
            Household.objects.filter(event=self.event, merged_into__isnull=True, size__gt=0)
            .exclude(status=Household.Status.RED)
            .values("basket_size")
            .annotate(n=Count("id"))
        )
        for row in rows:
            for item_id, qty in self.recipes.get(row["basket_size"], {}).items():
                reserved[item_id] += qty * row["n"]
        return reserved

    def positions(self) -> list[dict[str, Any]]:
        reserved = self.member_reservation()
        result = []
        for item in self.items:
            delivered = self.delivered(item.id)
            used_members = self.usage(item.id, sizes=MEMBER_SIZES)
            used_guests = self.usage(item.id, sizes=(BasketKind.GUEST,))
            expected_left = delivered - used_members - used_guests
            first_delivery = next((t for i, _, t in self.deliveries if i == item.id), None)
            last_in_line, gap, last_count, last_count_at = first_delivery, 0, None, None
            for item_id, quantity, at in self.hourly:
                if item_id != item.id:
                    continue
                expected_then = self.delivered(item.id, end=at) - self.usage(item.id, end=at)
                gap = expected_then - quantity
                if gap == 0:
                    last_in_line = at
                last_count, last_count_at = quantity, at
            if last_count is not None:
                left_now = (
                    last_count
                    + self.delivered(item.id, start=last_count_at)
                    - self.usage(item.id, start=last_count_at)
                )
            else:
                left_now = expected_left
            available = max(0, left_now - reserved.get(item.id, 0))
            result.append(
                {
                    "item_id": item.id,
                    "name": item.name,
                    "unit": item.unit,
                    "delivered": delivered,
                    "used_members": used_members,
                    "used_guests": used_guests,
                    "expected_left": expected_left,
                    "left_now": left_now,
                    "last_count": last_count,
                    "last_count_at": iso(last_count_at),
                    "gap": gap,
                    "gap_since": iso(last_in_line) if gap else None,
                    "reserved_for_members": reserved.get(item.id, 0),
                    "available_for_guests": available,
                    "guest_qty": self.recipes["guest"].get(item.id, 0),
                }
            )
        return result

    def packs_left(self, positions: list[dict[str, Any]] | None = None) -> int:
        rows = positions if positions is not None else self.positions()
        available = {row["item_id"]: row["available_for_guests"] for row in rows}
        return packs_from(available, self.recipes["guest"])

    def guest_rate_per_min(self, window_minutes: int = 10) -> float:
        since = now() - timedelta(minutes=window_minutes)
        served = sum(1 for size, at in self.handouts if size == BasketKind.GUEST and at > since)
        return served / window_minutes


def ink(event) -> dict[str, Any]:
    from apps.registry.models import Person

    people = Person.objects.filter(event=event).exclude(household__merged_into__isnull=False)
    members = people.exclude(kind=Person.Kind.CHILD).count()
    children = people.filter(kind=Person.Kind.CHILD).count()
    ratio = float(event.setting("expected_guest_ratio"))
    expected_guests = math.ceil(members * ratio)
    count_children = bool(event.setting("count_children"))
    to_ink = members + expected_guests + (children if count_children else 0)
    fingers = int(event.setting("fingers_per_vial"))
    desks = int(event.setting("desks"))
    return {
        "members": members,
        "children": children,
        "expected_guests": expected_guests,
        "count_children": count_children,
        "people_to_ink": to_ink,
        "fingers_per_vial": fingers,
        "desks": desks,
        "vials": ink_vials(to_ink, fingers, desks),
        "vials_used": event.setting("ink_vials_used"),
    }


def cutoff_preview(event, cutoff: int) -> dict[str, Any]:
    """How many standard and large baskets this cut-off gives, and whether the delivered stock covers them."""
    from apps.registry.models import Household

    sizes = list(
        Household.objects.filter(event=event, merged_into__isnull=True, size__gt=0).values_list(
            "size", flat=True
        )
    )
    large = sum(1 for size in sizes if size >= cutoff)
    standard = len(sizes) - large
    book = StockBook(event)
    rows = []
    covers: dict[int, int] = {}
    for item in book.items:
        needed = standard * book.recipes["standard"].get(item.id, 0) + large * book.recipes["large"].get(
            item.id, 0
        )
        delivered = book.delivered(item.id)
        covers[item.id] = max(0, delivered - needed)
        rows.append(
            {
                "item_id": item.id,
                "name": item.name,
                "delivered": delivered,
                "needed": needed,
                "left_for_guests": delivered - needed,
                "covered": delivered >= needed,
            }
        )
    return {
        "cutoff": cutoff,
        "households": len(sizes),
        "standard": standard,
        "large": large,
        "items": rows,
        "stock_entered": book.stock_ready,
        "all_covered": book.stock_ready and all(row["covered"] for row in rows),
        "guest_packs": packs_from(covers, book.recipes["guest"]),
    }


@transaction.atomic
def set_recipes(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """Admin sets items and recipes. Locked once handout starts: then a reason is required and logged."""
    require_role(ctx.staff, ADMIN)
    reason = str(payload.get("reason") or "").strip()
    if ctx.event.is_locked and not reason:
        raise ApiError(
            "locked_after_handout",
            "Recipes are locked now that handout has started. Give a reason to change them.",
        )
    rows = payload.get("items")
    if not isinstance(rows, list) or not rows:
        raise ApiError("validation_error", "Send at least one item.")
    before = stock_payload(ctx.event)
    for order, row in enumerate(rows):
        name = str(row.get("name") or "").strip()
        if not name:
            raise ApiError("validation_error", "Every item needs a name.")
        if row.get("id"):
            item = StockItem.objects.filter(event=ctx.event, id=row["id"]).first()
            if item is None:
                raise ApiError("not_found", f"Item {row['id']} was not found.")
            item.name, item.unit, item.sort_order = name, str(row.get("unit") or item.unit), order
            item.save()
        else:
            item, _ = StockItem.objects.get_or_create(
                event=ctx.event,
                name=name,
                defaults={"unit": str(row.get("unit") or "unit"), "sort_order": order},
            )
        recipe = row.get("recipe") or {}
        for size in BasketKind.values:
            try:
                quantity = int(recipe.get(size, 0))
            except (TypeError, ValueError):
                raise ApiError("validation_error", "Recipe quantities must be whole numbers.") from None
            if quantity < 0 or quantity > 100:
                raise ApiError("validation_error", "Recipe quantities must be between 0 and 100.")
            Recipe.objects.update_or_create(
                event=ctx.event, size=size, item=item, defaults={"quantity": quantity}
            )
    after = stock_payload(ctx.event)
    audit(
        ctx.event,
        "recipes.update",
        table="recipe",
        record_id=ctx.event.id,
        staff=ctx.staff,
        device=ctx.device,
        before=before,
        after=after,
        reason=reason,
    )
    emit_stock(ctx.event)
    return after


@transaction.atomic
def record_counts(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """Delivery count (Admin, optional second signer and delivery note) or hourly count (Lorry or Admin)."""
    kind = payload.get("kind")
    if kind not in StockCount.Kind.values:
        raise ApiError("validation_error", "kind must be delivery or hourly.")
    require_role(ctx.staff, ADMIN) if kind == StockCount.Kind.DELIVERY else require_role(
        ctx.staff, LORRY, ADMIN
    )
    action_id = ctx.action_id or parse_uuid(payload.get("id"), "id")
    counts = payload.get("counts")
    if not isinstance(counts, list) or not counts:
        raise ApiError("validation_error", "Enter at least one count.")
    counted_at = parse_client_time(payload.get("counted_at"), ctx.at)
    items = {item.id: item for item in StockItem.objects.filter(event=ctx.event)}
    created = []
    for row in counts:
        try:
            item_id, quantity = int(row.get("item_id")), int(row.get("quantity"))
        except (TypeError, ValueError, AttributeError):
            raise ApiError("validation_error", "Each count needs an item and a whole number.") from None
        if item_id not in items or quantity < 0:
            raise ApiError("validation_error", "Each count needs a known item and a number of 0 or more.")
        count_id = derived_uuid(action_id, f"count:{item_id}")
        count, _ = StockCount.objects.get_or_create(
            id=count_id,
            defaults={
                "event": ctx.event,
                "item": items[item_id],
                "quantity": quantity,
                "kind": kind,
                "counted_by": ctx.staff,
                "second_signer": str(payload.get("second_signer") or "")[:80],
                "delivery_note_ref": str(payload.get("delivery_note_ref") or "")[:60],
                "counted_at": counted_at,
                "device": ctx.device,
            },
        )
        created.append({"item_id": item_id, "name": items[item_id].name, "quantity": count.quantity})
    audit(
        ctx.event,
        f"stock.{kind}",
        table="stock_count",
        record_id=action_id,
        staff=ctx.staff,
        device=ctx.device,
        after={
            "counts": created,
            "second_signer": payload.get("second_signer") or "",
            "delivery_note_ref": payload.get("delivery_note_ref") or "",
            "counted_at": iso(counted_at),
        },
    )
    book = StockBook(ctx.event)
    return {"counts": created, "positions": book.positions()}
