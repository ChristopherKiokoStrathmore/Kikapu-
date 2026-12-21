"""Rule 6: stock arithmetic, packs left and the ink formula."""

from datetime import timedelta

import pytest

from apps.core.errors import ApiError
from apps.core.events import set_phase
from apps.core.timeutil import now
from apps.core.uuid7 import uuid7
from apps.handout.services import hand_out
from apps.stock.models import StockItem
from apps.stock.services import (
    StockBook,
    cutoff_preview,
    ink,
    ink_vials,
    packs_from,
    record_counts,
    set_recipes,
)

pytestmark = pytest.mark.django_db


def test_ink_formula_from_the_brief():
    assert ink_vials(1500, 500, 2) == 8
    assert ink_vials(1, 500, 6) == 8
    assert ink_vials(0, 500, 6) == 6


def test_ink_counts_members_expected_guests_and_children_when_on(register, event):
    register("Mary Wanjiru", "John Wanjiru", "Kevin Wanjiru", kinds=["adult", "adult", "child"])
    figures = ink(event)
    assert figures["members"] == 2
    assert figures["expected_guests"] == 4
    assert figures["people_to_ink"] == 6
    event.settings = {"count_children": True}
    event.save()
    assert ink(event)["people_to_ink"] == 7


def test_packs_left_is_the_minimum_over_items():
    assert packs_from({1: 10, 2: 7, 3: 100}, {1: 1, 2: 2, 3: 1}) == 3
    assert packs_from({1: 0}, {1: 1}) == 0


def test_expected_gap_and_time_last_in_line(register, ctx, event, delivered):
    delivered(100)
    hid = register("Mary Wanjiru")["household"]["id"]
    hand_out(ctx("lorry", action_id=uuid7(), at=now() - timedelta(minutes=30)), {"household_id": hid})
    flour = StockItem.objects.get(event=event, name__startswith="Maize")
    record_counts(
        ctx("lorry", at=now() - timedelta(minutes=20)),
        {"id": str(uuid7()), "kind": "hourly", "counts": [{"item_id": flour.id, "quantity": 98}]},
    )
    record_counts(
        ctx("lorry", at=now() - timedelta(minutes=5)),
        {"id": str(uuid7()), "kind": "hourly", "counts": [{"item_id": flour.id, "quantity": 95}]},
    )
    row = next(p for p in StockBook(event).positions() if p["item_id"] == flour.id)
    assert row["expected_left"] == 98
    assert row["gap"] == 3
    assert row["gap_since"] is not None  # the 20-minutes-ago count was the last one in line
    assert row["left_now"] == 95


def test_members_baskets_are_reserved_before_guest_packs(register, event, delivered):
    delivered(10)
    for _ in range(3):
        register("Mary Wanjiru")
    # 3 standard baskets owe 2 flour, 2 rice, 1 oil, 1 sugar each: 6 rice of 10 are reserved.
    assert StockBook(event).packs_left() == 4


def test_delivery_needs_admin_and_hourly_count_lorry(ctx, event):
    flour = StockItem.objects.get(event=event, name__startswith="Maize")
    with pytest.raises(ApiError) as exc:
        record_counts(
            ctx("lorry"),
            {"id": str(uuid7()), "kind": "delivery", "counts": [{"item_id": flour.id, "quantity": 10}]},
        )
    assert exc.value.code == "role_forbidden"
    with pytest.raises(ApiError):
        record_counts(
            ctx("desk"),
            {"id": str(uuid7()), "kind": "hourly", "counts": [{"item_id": flour.id, "quantity": 10}]},
        )


def test_recipes_lock_when_handout_starts(ctx, event):
    items = [{"name": "Maize flour 2 kg", "unit": "bag", "recipe": {"standard": 3, "large": 4, "guest": 1}}]
    set_recipes(ctx("admin"), {"items": items})
    set_phase(ctx("admin"), {"start_handout": True})
    event.refresh_from_db()
    with pytest.raises(ApiError) as exc:
        set_recipes(ctx("admin"), {"items": items})
    assert exc.value.code == "locked_after_handout"
    set_recipes(ctx("admin"), {"items": items, "reason": "Short delivery"})


def test_cutoff_preview_counts_baskets_and_stock_cover(register, event, delivered):
    register("Mary Wanjiru")
    register("Mary Kamau", "John Kamau", "Kevin Kamau", "Grace Kamau", "Faith Kamau", "David Kamau")
    preview = cutoff_preview(event, 6)
    assert (preview["standard"], preview["large"]) == (1, 1)
    assert preview["stock_entered"] is False
    delivered(100)
    assert cutoff_preview(event, 6)["all_covered"] is True
