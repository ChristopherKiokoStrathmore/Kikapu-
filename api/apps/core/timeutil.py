from datetime import date, datetime, time, timedelta

from django.utils import timezone
from django.utils.dateparse import parse_datetime

MAX_CLOCK_SKEW = timedelta(hours=24)


def now() -> datetime:
    return timezone.now()


def today() -> date:
    """Today in the event's time zone (Africa/Nairobi). Never now().date(): that is the UTC date, which is
    still yesterday until 3 am in Nairobi."""
    return timezone.localdate()


def local_date(value: datetime) -> date:
    return timezone.localdate(value)


def end_of_day(day: date) -> datetime:
    return datetime.combine(day, time(23, 59, 59), tzinfo=timezone.get_default_timezone())


def parse_client_time(value, fallback: datetime) -> datetime:
    """Device time (already corrected by the phone's clock offset). A broken clock falls back to server time."""
    if not value:
        return fallback
    parsed = parse_datetime(value) if isinstance(value, str) else value
    if not isinstance(parsed, datetime):
        return fallback
    if timezone.is_naive(parsed):
        parsed = timezone.make_aware(parsed)
    if abs(parsed - fallback) > MAX_CLOCK_SKEW:
        return fallback
    return parsed


def iso(value: datetime | None) -> str | None:
    return timezone.localtime(value).isoformat() if value else None


def clock(value: datetime | None) -> str:
    """2:14 pm, for messages shown to people."""
    if not value:
        return ""
    local = timezone.localtime(value)
    hour = local.hour % 12 or 12
    return f"{hour}:{local.minute:02d} {'pm' if local.hour >= 12 else 'am'}"
