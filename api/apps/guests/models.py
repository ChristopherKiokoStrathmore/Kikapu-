from django.contrib.postgres.fields import ArrayField
from django.db import models

from apps.core.models import TimeStamped


class Guest(TimeStamped):
    """Someone from outside, registered at the gate with a pre-printed, church-stamped slip."""

    id = models.UUIDField(primary_key=True)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="guests")
    slip_number = models.PositiveIntegerField()
    name = models.CharField(max_length=120)
    area = models.CharField(max_length=80)
    phone = models.CharField(max_length=16, blank=True)
    sms_consent = models.BooleanField(default=False)
    registered_at = models.DateTimeField()
    registered_by = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    served_at = models.DateTimeField(null=True, blank=True)
    left_at = models.DateTimeField(null=True, blank=True)
    delete_after = models.DateField()

    class Meta:
        ordering = ["slip_number"]
        constraints = [models.UniqueConstraint(fields=["event", "slip_number"], name="uq_slip")]

    def __str__(self) -> str:
        return f"Slip {self.slip_number}"


class SlipBook(TimeStamped):
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="slip_books")
    first_number = models.PositiveIntegerField()
    last_number = models.PositiveIntegerField()
    stamped_by = models.CharField(max_length=80, blank=True)
    printed_at = models.DateField(null=True, blank=True)
    spoiled = ArrayField(models.PositiveIntegerField(), default=list, blank=True)

    class Meta:
        ordering = ["first_number"]

    def __str__(self) -> str:
        return f"Slips {self.first_number} to {self.last_number}"
