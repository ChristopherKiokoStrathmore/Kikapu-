"""Small helpers shared by the service layers."""

import uuid
from typing import Any

from .errors import ApiError


def parse_uuid(value: Any, field: str = "id") -> uuid.UUID:
    try:
        return uuid.UUID(str(value))
    except (TypeError, ValueError, AttributeError):
        raise ApiError(
            "validation_error", f"{field} must be a UUID.", {"fields": {field: "Not a UUID."}}
        ) from None


def missing(ref_id: Any, what: str) -> ApiError:
    """not_found, or depends_on_rejected when the action that would have created it was rejected."""
    from apps.sync.models import ClientAction

    if ClientAction.objects.filter(entity_id=str(ref_id), status=ClientAction.Status.REJECTED).exists():
        return ApiError(
            "depends_on_rejected",
            f"The {what} this depends on was not saved, so this was not saved either.",
            {"ref": str(ref_id)},
        )
    return ApiError("not_found", f"That {what} was not found.", {"ref": str(ref_id)})


def require_reason(reason: Any) -> str:
    text = str(reason or "").strip()
    if not text:
        raise ApiError("reason_required", "Give a reason. It goes in the log with your name.")
    return text[:500]


def require_live(event) -> None:
    if event.status != event.Status.LIVE:
        message = (
            "The event has closed." if event.status == event.Status.CLOSED else "The event is not live yet."
        )
        raise ApiError("event_not_live", message, {"status": event.status})
