from django.db import models
from django.db.models import Q

from apps.core.models import TimeStamped
from apps.core.uuid7 import uuid7


class Handout(TimeStamped):
    """One basket or guest pack. The id is the client action id.

    The partial unique indexes are the final guard: one live handout per household, one live pack per
    guest. A voided handout does not count.
    """

    class Size(models.TextChoices):
        STANDARD = "standard", "Standard"
        LARGE = "large", "Large"
        GUEST = "guest", "Guest pack"

    class Source(models.TextChoices):
        APP = "app", "App"
        PAPER = "paper", "Paper catch-up"

    id = models.UUIDField(primary_key=True)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="handouts")
    household = models.ForeignKey(
        "registry.Household", null=True, blank=True, on_delete=models.PROTECT, related_name="handouts"
    )
    guest = models.ForeignKey(
        "guests.Guest", null=True, blank=True, on_delete=models.SET_NULL, related_name="handouts"
    )
    guest_slip_number = models.PositiveIntegerField(null=True, blank=True)
    basket_size = models.CharField(max_length=8, choices=Size.choices)
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    staff = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    vouched_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    handed_at_device = models.DateTimeField()
    received_at = models.DateTimeField(auto_now_add=True)
    voided_at = models.DateTimeField(null=True, blank=True)
    void_reason = models.TextField(blank=True)
    voided_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    outside_range = models.BooleanField(default=False)
    copy_age_seconds = models.PositiveIntegerField(null=True, blank=True)
    source = models.CharField(max_length=6, choices=Source.choices, default=Source.APP)

    class Meta:
        ordering = ["handed_at_device"]
        constraints = [
            models.UniqueConstraint(
                fields=["household"],
                condition=Q(voided_at__isnull=True, household__isnull=False),
                name="uq_one_live_handout_per_household",
            ),
            models.UniqueConstraint(
                fields=["guest"],
                condition=Q(voided_at__isnull=True, guest__isnull=False),
                name="uq_one_live_pack_per_guest",
            ),
            # A pack can be ticked by slip number before the gate phone's registration reaches the server, so
            # the slip is guarded too (docs/decisions.md D38).
            models.UniqueConstraint(
                fields=["event", "guest_slip_number"],
                condition=Q(voided_at__isnull=True, guest_slip_number__isnull=False),
                name="uq_one_live_pack_per_slip",
            ),
            # Household handouts are baskets; guest handouts are packs. The guest link can be cleared by
            # the purge, so the slip number is kept on the handout (docs/decisions.md D15).
            models.CheckConstraint(
                condition=(
                    Q(household__isnull=False, basket_size__in=["standard", "large"])
                    | Q(household__isnull=True, basket_size="guest")
                ),
                name="ck_handout_target",
            ),
        ]
        indexes = [models.Index(fields=["event", "handed_at_device"], name="ix_handout_time")]

    @property
    def is_live(self) -> bool:
        return self.voided_at is None


class Conflict(TimeStamped):
    """A refused second claim, for the administrator to check after an offline clash."""

    class Status(models.TextChoices):
        OPEN = "open", "Open"
        RESOLVED = "resolved", "Resolved"

    id = models.UUIDField(primary_key=True, default=uuid7)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="conflicts")
    household = models.ForeignKey(
        "registry.Household", null=True, blank=True, on_delete=models.CASCADE, related_name="conflicts"
    )
    guest = models.ForeignKey(
        "guests.Guest", null=True, blank=True, on_delete=models.SET_NULL, related_name="conflicts"
    )
    winning_handout = models.ForeignKey(Handout, on_delete=models.PROTECT, related_name="conflicts")
    losing_action_id = models.UUIDField()
    losing_device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    losing_staff = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    losing_time = models.DateTimeField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.OPEN, db_index=True)
    resolution = models.TextField(blank=True)
    resolved_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    resolved_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        ordering = ["created_at"]
