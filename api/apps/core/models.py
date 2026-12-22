import secrets

from django.contrib.postgres.fields import ArrayField
from django.core.serializers.json import DjangoJSONEncoder
from django.db import models

from .uuid7 import uuid7


def new_hash_secret() -> str:
    return secrets.token_hex(32)


class TimeStamped(models.Model):
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        abstract = True


class EventQuerySet(models.QuerySet):
    def current(self) -> "Event | None":
        """The live event, else the newest one being set up, else the newest closed one."""
        for status in (Event.Status.LIVE, Event.Status.SETUP, Event.Status.CLOSED):
            event = (
                self.filter(status=status, practice_of__isnull=True).order_by("-date", "-created_at").first()
            )
            if event:
                return event
        return None


class Event(TimeStamped):
    """One food day. Everything else belongs to an event, so the system can run again next year."""

    class Status(models.TextChoices):
        SETUP = "setup", "Setup"
        LIVE = "live", "Live"
        CLOSED = "closed", "Closed"

    PHASES = {
        1: "Registration",
        2: "Review",
        3: "Set basket sizes",
        4: "Lorry and stock",
        5: "Hand over",
        6: "Guests",
        7: "Close",
    }

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    name = models.CharField(max_length=80)
    date = models.DateField()
    status = models.CharField(max_length=8, choices=Status.choices, default=Status.SETUP)
    phase = models.PositiveSmallIntegerField(default=1)
    handout_started_at = models.DateTimeField(null=True, blank=True)
    gate_closed_at = models.DateTimeField(null=True, blank=True)
    serving_up_to = models.PositiveIntegerField(null=True, blank=True)
    settings = models.JSONField(default=dict, blank=True, encoder=DjangoJSONEncoder)
    hash_secret = models.CharField(max_length=64, default=new_hash_secret, editable=False)
    # Practice mode (docs/decisions.md D66): practice data lives in a twin event, so it can never mix with real
    # data. practice_on is set on the real event; practice_of links a twin to its real event.
    practice_on = models.BooleanField(default=False)
    practice_of = models.ForeignKey(
        "self", null=True, blank=True, on_delete=models.PROTECT, related_name="practice_twins"
    )

    objects = EventQuerySet.as_manager()

    class Meta:
        ordering = ["-date", "-created_at"]
        constraints = [
            models.CheckConstraint(condition=models.Q(phase__gte=1, phase__lte=7), name="ck_event_phase"),
        ]

    def __str__(self) -> str:
        return f"{self.name} ({self.date})"

    @property
    def is_locked(self) -> bool:
        return self.handout_started_at is not None

    @property
    def gate_open(self) -> bool:
        return self.gate_closed_at is None

    def setting(self, key: str):
        from .settings_schema import get_setting

        return get_setting(self, key)


class AuditLog(models.Model):
    """Append only. A database trigger refuses UPDATE and DELETE on this table."""

    id = models.BigAutoField(primary_key=True)
    event = models.ForeignKey(Event, on_delete=models.PROTECT, related_name="+")
    actor_staff = models.ForeignKey(
        "accounts.Staff", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    device = models.ForeignKey(
        "accounts.Device", null=True, blank=True, on_delete=models.PROTECT, related_name="+"
    )
    action = models.CharField(max_length=48, db_index=True)
    table = models.CharField(max_length=48)
    record_id = models.CharField(max_length=64)
    before = models.JSONField(null=True, blank=True, encoder=DjangoJSONEncoder)
    after = models.JSONField(null=True, blank=True, encoder=DjangoJSONEncoder)
    reason = models.TextField(blank=True)
    at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["id"]

    def __str__(self) -> str:
        return f"{self.at:%H:%M:%S} {self.action} {self.table}:{self.record_id}"


class ChangeLog(models.Model):
    """The sync feed. Its id is the cursor; inserts take the event advisory lock (see changelog.py)."""

    class Op(models.TextChoices):
        UPSERT = "upsert", "Upsert"
        DELETE = "delete", "Delete"

    id = models.BigAutoField(primary_key=True)
    event = models.ForeignKey(Event, on_delete=models.CASCADE, related_name="+")
    entity = models.CharField(max_length=24)
    entity_id = models.CharField(max_length=64)
    op = models.CharField(max_length=8, choices=Op.choices, default=Op.UPSERT)
    roles = ArrayField(models.CharField(max_length=8))
    payload = models.JSONField(encoder=DjangoJSONEncoder)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [
            models.Index(fields=["event", "id"], name="ix_changelog_event_id"),
            models.Index(fields=["event", "entity", "entity_id", "id"], name="ix_changelog_entity"),
        ]

    def __str__(self) -> str:
        return f"{self.id} {self.op} {self.entity}:{self.entity_id}"
