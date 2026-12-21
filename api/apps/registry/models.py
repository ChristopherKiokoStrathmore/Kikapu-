from django.core.serializers.json import DjangoJSONEncoder
from django.db import models

from apps.core.models import TimeStamped
from apps.core.uuid7 import uuid7


class Household(TimeStamped):
    """One house. The key is its phone number (E.164) or a church ID; unique per event."""

    class KeyType(models.TextChoices):
        PHONE = "phone", "Phone"
        CHURCH_ID = "church_id", "Church ID"

    class Status(models.TextChoices):
        GREEN = "green", "Ready to collect"
        ORANGE = "orange", "Needs a deacon"
        RED = "red", "Collected"

    class BasketSize(models.TextChoices):
        STANDARD = "standard", "Standard"
        LARGE = "large", "Large"

    id = models.UUIDField(primary_key=True, default=uuid7)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="households")
    key = models.CharField(max_length=16)
    key_type = models.CharField(max_length=10, choices=KeyType.choices)
    shares_phone_with = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    size = models.PositiveSmallIntegerField(default=0)
    basket_size = models.CharField(max_length=8, choices=BasketSize.choices, default=BasketSize.STANDARD)
    size_confirmed_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.GREEN)
    collected_at = models.DateTimeField(null=True, blank=True)
    surname_initial = models.CharField(max_length=1, db_index=True, blank=True)
    display_name = models.CharField(max_length=120, blank=True)
    merged_into = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.SET_NULL, related_name="merged_from"
    )
    registered_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["display_name"]
        constraints = [models.UniqueConstraint(fields=["event", "key"], name="uq_household_key")]

    def __str__(self) -> str:
        return f"{self.display_name or self.key} ({self.status})"


class Person(TimeStamped):
    """A person in a house. household is null for a parked youth waiting for a parent to register."""

    class Kind(models.TextChoices):
        ADULT = "adult", "Adult"
        YOUTH = "youth", "Youth"
        CHILD = "child", "Child"

    id = models.UUIDField(primary_key=True, default=uuid7)
    household = models.ForeignKey(
        Household, null=True, blank=True, on_delete=models.CASCADE, related_name="people"
    )
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="people")
    full_name = models.CharField(max_length=120)
    name_norm = models.CharField(max_length=120, db_index=True)
    phone = models.CharField(max_length=16, blank=True, db_index=True)
    kind = models.CharField(max_length=6, choices=Kind.choices, default=Kind.ADULT)
    parent1_name = models.CharField(max_length=120, blank=True)
    parent2_name = models.CharField(max_length=120, blank=True)
    parent1_phone = models.CharField(max_length=16, blank=True)
    parent2_phone = models.CharField(max_length=16, blank=True)
    parents_elsewhere = models.BooleanField(default=False)
    registered_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return self.full_name


class Flag(TimeStamped):
    """Something the app could not decide. People who know the family decide, not the app."""

    class Type(models.TextChoices):
        NEAR_MATCH = "near_match", "Near match"
        POSSIBLE_DUPLICATE = "possible_duplicate", "Possible duplicate"
        PARKED_YOUTH = "parked_youth", "Parked youth"
        LARGE_SIZE = "large_size", "Large basket"
        CHURCH_ID = "church_id", "No phone (church ID)"
        SHARED_PHONE = "shared_phone", "Shared phone"
        OFFLINE_CONFLICT = "offline_conflict", "Offline conflict"

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        RESOLVED = "resolved", "Resolved"

    class Resolution(models.TextChoices):
        CONFIRMED = "confirmed", "Confirmed"
        MERGED = "merged", "Merged"
        VOUCHED = "vouched", "Vouched"
        REJECTED = "rejected", "Rejected"
        AUTO = "auto", "Resolved by the app"

    id = models.UUIDField(primary_key=True, default=uuid7)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="flags")
    household = models.ForeignKey(
        Household, null=True, blank=True, on_delete=models.CASCADE, related_name="flags"
    )
    person = models.ForeignKey(Person, null=True, blank=True, on_delete=models.CASCADE, related_name="flags")
    type = models.CharField(max_length=20, choices=Type.choices)
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN, db_index=True)
    resolution = models.CharField(max_length=10, choices=Resolution.choices, blank=True)
    reason = models.TextField(blank=True)
    resolved_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)
    details = models.JSONField(default=dict, blank=True, encoder=DjangoJSONEncoder)

    class Meta:
        ordering = ["created_at"]

    def __str__(self) -> str:
        return f"{self.type} ({self.status})"


# A house with any of these open is orange: the lorry serves green houses only (docs/decisions.md D16).
BLOCKING_FLAG_TYPES = frozenset(
    {
        Flag.Type.NEAR_MATCH,
        Flag.Type.POSSIBLE_DUPLICATE,
        Flag.Type.CHURCH_ID,
        Flag.Type.SHARED_PHONE,
    }
)
