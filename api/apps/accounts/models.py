from django.conf import settings
from django.contrib.auth.hashers import check_password, make_password
from django.db import models

from apps.core.models import TimeStamped
from apps.core.uuid7 import uuid7


class Role(models.TextChoices):
    DESK = "desk", "Desk"
    LORRY = "lorry", "Lorry"
    GATE = "gate", "Gate"
    ADMIN = "admin", "Admin"
    DEVELOPER = "developer", "Developer"


ROLE_GROUPS = {
    Role.DESK: "Desk",
    Role.LORRY: "Lorry",
    Role.GATE: "Gate",
    Role.ADMIN: "Admin",
    Role.DEVELOPER: "Developer",
}


class Staff(TimeStamped):
    """A person working on the day. Signs in on a phone with a staff code and a PIN."""

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="staff")
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="staff")
    staff_code = models.CharField(max_length=16, help_text="Staff phone number, normalised")
    # A developer reads everything and changes nothing, until they unlock editing with a reason (break-glass).
    edit_unlocked_until = models.DateTimeField(null=True, blank=True)
    display_name = models.CharField(max_length=80)
    role = models.CharField(max_length=12, choices=Role.choices)
    is_named_deacon = models.BooleanField(default=False)
    own_household = models.ForeignKey(
        "registry.Household", null=True, blank=True, on_delete=models.SET_NULL, related_name="+"
    )
    pin_hash = models.CharField(max_length=128)
    # Set for new and reset staff, whose PIN is the default (1234): every call but changing it is refused.
    must_change_pin = models.BooleanField(default=False)
    failed_tries = models.PositiveSmallIntegerField(default=0)
    locked_until = models.DateTimeField(null=True, blank=True)
    active = models.BooleanField(default=True)

    class Meta:
        verbose_name_plural = "staff"
        ordering = ["staff_code"]
        constraints = [models.UniqueConstraint(fields=["event", "staff_code"], name="uq_staff_code")]

    def __str__(self) -> str:
        return f"{self.staff_code} {self.display_name} ({self.role})"

    def set_pin(self, pin: str) -> None:
        self.pin_hash = make_password(pin)

    def check_pin(self, pin: str) -> bool:
        return bool(pin) and check_password(pin, self.pin_hash)


class Device(TimeStamped):
    """A physical phone, claimed at first sign-in. Its short code makes offline church IDs unique."""

    id = models.UUIDField(primary_key=True, default=uuid7, editable=False)
    event = models.ForeignKey("core.Event", on_delete=models.CASCADE, related_name="devices")
    label = models.CharField(max_length=24)
    short_code = models.CharField(max_length=3)
    install_id = models.UUIDField(null=True, blank=True)
    last_sync_at = models.DateTimeField(null=True, blank=True)
    last_cursor = models.BigIntegerField(default=0)
    outbox_pending = models.PositiveIntegerField(default=0)
    app_version = models.CharField(max_length=20, blank=True)
    revoked = models.BooleanField(default=False)

    class Meta:
        ordering = ["label"]
        constraints = [
            models.UniqueConstraint(fields=["event", "label"], name="uq_device_label"),
            models.UniqueConstraint(fields=["event", "short_code"], name="uq_device_short_code"),
            models.UniqueConstraint(fields=["event", "install_id"], name="uq_device_install"),
        ]

    def __str__(self) -> str:
        return f"{self.label} ({self.short_code})"


class DeviceSession(TimeStamped):
    """Who was signed in on which phone, and when. Used to accept queued actions from the outbox."""

    id = models.BigAutoField(primary_key=True)
    device = models.ForeignKey(Device, on_delete=models.CASCADE, related_name="sessions")
    staff = models.ForeignKey(Staff, on_delete=models.CASCADE, related_name="sessions")
    token_hash = models.CharField(max_length=64, unique=True)
    started_at = models.DateTimeField()
    ends_at = models.DateTimeField()
    revoked_at = models.DateTimeField(null=True, blank=True)

    class Meta:
        indexes = [models.Index(fields=["device", "staff", "started_at"], name="ix_session_lookup")]

    def __str__(self) -> str:
        return f"{self.staff.staff_code} on {self.device.label} from {self.started_at:%H:%M}"
