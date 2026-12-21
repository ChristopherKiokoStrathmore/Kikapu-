from django.core.serializers.json import DjangoJSONEncoder
from django.db import models


class ClientAction(models.Model):
    """The idempotency store. A replayed action gets its stored result back, verbatim."""

    class Status(models.TextChoices):
        APPLIED = "applied", "Applied"
        REJECTED = "rejected", "Rejected"
        CONFLICT = "conflict", "Conflict"

    id = models.UUIDField(primary_key=True)
    device = models.ForeignKey("accounts.Device", on_delete=models.CASCADE, related_name="actions")
    staff = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    type = models.CharField(max_length=32)
    seq = models.PositiveIntegerField(default=0)
    entity_id = models.CharField(max_length=64, blank=True, db_index=True)
    received_at = models.DateTimeField(auto_now_add=True)
    status = models.CharField(max_length=8, choices=Status.choices)
    result = models.JSONField(encoder=DjangoJSONEncoder)

    class Meta:
        ordering = ["received_at"]

    def __str__(self) -> str:
        return f"{self.type} {self.status}"
