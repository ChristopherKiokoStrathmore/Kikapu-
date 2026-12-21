"""Event settings: defaults, validation and the lock that applies once handout starts."""

import re
import string
from collections.abc import Callable
from typing import Any

from .errors import ApiError

DEFAULTS: dict[str, Any] = {
    "large_cutoff": 6,
    "fingers_per_vial": 500,
    "desks": 6,
    "expected_guest_ratio": 2.0,
    "count_children": False,
    "warn_minutes": 10,
    "warn_floor": 20,
    "close_rule": "packs_le_pen",
    "surname_split": [],
    "min_app_version": "1.0.0",
    "idle_lock_minutes": 10,
    "sms_code_check": False,  # OPEN: not built, stub only (brief section 13)
    "name_match_threshold": 90,
    "guest_retention_days": 30,
    "church_name": "our church",
    "service_times": "Sunday service at 10 am",
    "sms_template": (
        "Thank you for joining us at the {event}. You are always welcome at {church}: {service_times}."
    ),
    "ink_vials_used": None,
}

# Brief 3.3: the cut-off, recipes and guest pack lock when handout starts. Recipes lock in stock/services.py.
LOCKED_AFTER_HANDOUT = {"large_cutoff"}
SMS_PLACEHOLDERS = {"event", "church", "service_times"}


def _int(low: int, high: int) -> Callable[[Any], int]:
    def check(value: Any) -> int:
        if isinstance(value, bool) or not isinstance(value, int | str):
            raise ValueError("Must be a whole number.")
        number = int(value)
        if not low <= number <= high:
            raise ValueError(f"Must be between {low} and {high}.")
        return number

    return check


def _optional_int(low: int, high: int) -> Callable[[Any], int | None]:
    inner = _int(low, high)
    return lambda value: None if value in (None, "") else inner(value)


def _float(low: float, high: float) -> Callable[[Any], float]:
    def check(value: Any) -> float:
        if isinstance(value, bool):
            raise ValueError("Must be a number.")
        number = float(value)
        if not low <= number <= high:
            raise ValueError(f"Must be between {low} and {high}.")
        return number

    return check


def _bool(value: Any) -> bool:
    if not isinstance(value, bool):
        raise ValueError("Must be true or false.")
    return value


def _choice(*options: str) -> Callable[[Any], str]:
    def check(value: Any) -> str:
        if value not in options:
            raise ValueError(f"Must be one of: {', '.join(options)}.")
        return value

    return check


def _text(max_length: int) -> Callable[[Any], str]:
    def check(value: Any) -> str:
        if not isinstance(value, str) or not value.strip():
            raise ValueError("Must not be empty.")
        if len(value) > max_length:
            raise ValueError(f"Must be {max_length} characters or fewer.")
        return value.strip()

    return check


def _version(value: Any) -> str:
    if not isinstance(value, str) or not re.fullmatch(r"\d+\.\d+\.\d+", value):
        raise ValueError("Must look like 1.4.0.")
    return value


def _sms_template(value: Any) -> str:
    text = _text(300)(value)
    names = {field for _, field, _, _ in string.Formatter().parse(text) if field}
    unknown = names - SMS_PLACEHOLDERS
    if unknown:
        raise ValueError(f"Unknown placeholder: {', '.join(sorted(unknown))}.")
    return text


def _surname_split(value: Any) -> list[dict[str, str]]:
    if not isinstance(value, list):
        raise ValueError("Must be a list.")
    cleaned = []
    for row in value:
        if not isinstance(row, dict):
            raise ValueError("Each row needs device_label, from and to.")
        label = str(row.get("device_label", "")).strip()
        low = str(row.get("from", "")).strip().upper()
        high = str(row.get("to", "")).strip().upper()
        if not label or not re.fullmatch(r"[A-Z]", low) or not re.fullmatch(r"[A-Z]", high) or low > high:
            raise ValueError("Each row needs a device label and letters from A to Z, in order.")
        cleaned.append({"device_label": label, "from": low, "to": high})
    return cleaned


VALIDATORS: dict[str, Callable[[Any], Any]] = {
    "large_cutoff": _int(2, 30),
    "fingers_per_vial": _int(50, 5000),
    "desks": _int(1, 50),
    "expected_guest_ratio": _float(0, 20),
    "count_children": _bool,
    "warn_minutes": _int(1, 120),
    "warn_floor": _int(0, 1000),
    "close_rule": _choice("packs_le_pen", "manual"),
    "surname_split": _surname_split,
    "min_app_version": _version,
    "idle_lock_minutes": _int(1, 120),
    "sms_code_check": _bool,
    "name_match_threshold": _int(70, 100),
    "guest_retention_days": _int(1, 365),
    "church_name": _text(80),
    "service_times": _text(120),
    "sms_template": _sms_template,
    "ink_vials_used": _optional_int(0, 10000),
}


def get_setting(event, key: str) -> Any:
    stored = event.settings or {}
    return stored.get(key, DEFAULTS[key])


def effective(event) -> dict[str, Any]:
    stored = {k: v for k, v in (event.settings or {}).items() if k in DEFAULTS}
    return {**DEFAULTS, **stored}


def validate_changes(changes: Any) -> dict[str, Any]:
    if not isinstance(changes, dict) or not changes:
        raise ApiError("validation_error", "Send at least one setting to change.")
    errors: dict[str, str] = {}
    cleaned: dict[str, Any] = {}
    for key, value in changes.items():
        validator = VALIDATORS.get(key)
        if validator is None:
            errors[key] = "Unknown setting."
            continue
        try:
            cleaned[key] = validator(value)
        except (TypeError, ValueError) as exc:
            errors[key] = str(exc) or "Not valid."
    if errors:
        raise ApiError("validation_error", "Some settings are not valid.", {"fields": errors})
    return cleaned
