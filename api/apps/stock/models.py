from django.db import models

from apps.core.models import TimeStamped
from apps.core.uuid7 import uuid7


class BasketKind(models.TextChoices):
    STANDARD = "standard", "Standard"
    LARGE = "large", "Large"
    GUEST = "guest", "Guest pack"


class StockItem(TimeStamped):
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="stock_items")
    name = models.CharField(max_length=60)
    unit = models.CharField(max_length=20, default="unit")
    sort_order = models.PositiveSmallIntegerField(default=0)

    class Meta:
        ordering = ["sort_order", "name"]
        constraints = [models.UniqueConstraint(fields=["event", "name"], name="uq_stock_item_name")]

    def __str__(self) -> str:
        return self.name


class Recipe(TimeStamped):
    """How many of an item go in one standard basket, one large basket, or one guest pack."""

    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="recipes")
    size = models.CharField(max_length=8, choices=BasketKind.choices)
    item = models.ForeignKey(StockItem, on_delete=models.CASCADE, related_name="recipes")
    quantity = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["event", "size", "item"], name="uq_recipe")]

    def __str__(self) -> str:
        return f"{self.size}: {self.quantity} x {self.item}"


class StockCount(TimeStamped):
    class Kind(models.TextChoices):
        DELIVERY = "delivery", "Delivery"
        HOURLY = "hourly", "Hourly count"

    id = models.UUIDField(primary_key=True, default=uuid7)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="stock_counts")
    item = models.ForeignKey(StockItem, on_delete=models.PROTECT, related_name="counts")
    quantity = models.PositiveIntegerField()
    kind = models.CharField(max_length=8, choices=Kind.choices)
    counted_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    second_signer = models.CharField(max_length=80, blank=True)
    delivery_note_ref = models.CharField(max_length=60, blank=True)
    counted_at = models.DateTimeField()
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["counted_at"]
