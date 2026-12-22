"""Event state: settings, phases and the handout lock (brief 3 and 7.4)."""

from typing import Any

from django.db import transaction

from .audit import audit
from .changelog import ALL_ROLES, emit
from .context import Ctx
from .errors import ApiError
from .models import Event
from .permissions import ADMIN, require_role
from .settings_schema import LOCKED_AFTER_HANDOUT, effective, validate_changes
from .timeutil import iso, now

PUBLIC_SETTINGS = (
    "large_cutoff",
    "surname_split",
    "idle_lock_minutes",
    "min_app_version",
    "warn_minutes",
    "warn_floor",
    "close_rule",
    "count_children",
    "church_name",
)


def event_payload(event: Event, *, admin: bool = False) -> dict[str, Any]:
    settings = effective(event)
    return {
        "id": str(event.id),
        "name": event.name,
        "date": event.date.isoformat(),
        "status": event.status,
        "phase": event.phase,
        "phase_name": Event.PHASES.get(event.phase, ""),
        "handout_started_at": iso(event.handout_started_at),
        "locked": event.is_locked,
        "gate_closed_at": iso(event.gate_closed_at),
        "serving_up_to": event.serving_up_to,
        "settings": settings if admin else {k: settings[k] for k in PUBLIC_SETTINGS},
        "practice": event.practice_of_id is not None,
        "home_event_id": str(event.practice_of_id or event.id),
    }


def emit_event(event: Event) -> None:
    emit(event, "event", event.id, event_payload(event, admin=True), ALL_ROLES)


def lock_event(event: Event) -> Event:
    return Event.objects.select_for_update().get(id=event.id)


@transaction.atomic
def update_settings(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """PATCH /event/settings. After handout starts, the locked settings need a reason (brief 4, rule 5)."""
    require_role(ctx.staff, ADMIN)
    event = lock_event(ctx.event)
    changes = validate_changes(payload.get("settings", payload.get("changes")))
    reason = str(payload.get("reason") or "").strip()
    before = effective(event)
    touched_locked = {key for key in changes if key in LOCKED_AFTER_HANDOUT and changes[key] != before[key]}
    if event.is_locked and touched_locked and not reason:
        raise ApiError(
            "locked_after_handout",
            "This is locked now that handout has started. Give a reason to change it.",
            {"settings": sorted(touched_locked)},
        )
    event.settings = {**(event.settings or {}), **changes}
    event.save(update_fields=["settings", "updated_at"])
    ctx.event = event
    changed_houses = 0
    if "large_cutoff" in touched_locked and not event.is_locked:
        from apps.registry.services import apply_cutoff

        changed_houses = apply_cutoff(ctx)
    audit(
        event,
        "event.settings",
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
        before={k: before[k] for k in changes},
        after=changes,
        reason=reason,
    )
    emit_event(event)
    return {"event": event_payload(event, admin=True), "households_changed": changed_houses}


@transaction.atomic
def set_phase(ctx: Ctx, payload: dict) -> dict[str, Any]:
    """POST /event/phase: move the phase, set the status, or start handout (which sets the lock)."""
    require_role(ctx.staff, ADMIN)
    event = lock_event(ctx.event)
    before = event_payload(event, admin=True)
    reason = str(payload.get("reason") or "").strip()

    status = payload.get("status")
    if status is not None:
        if status not in Event.Status.values:
            raise ApiError("validation_error", "Status must be setup, live or closed.")
        if event.status == Event.Status.CLOSED and status != Event.Status.CLOSED and not reason:
            raise ApiError("reason_required", "Give a reason to reopen a closed event.")
        event.status = status
        if status == Event.Status.CLOSED and event.gate_closed_at is None:
            event.gate_closed_at = now()

    phase = payload.get("phase")
    if phase is not None:
        try:
            phase = int(phase)
        except (TypeError, ValueError):
            raise ApiError("validation_error", "Phase must be a number from 1 to 7.") from None
        if not 1 <= phase <= 7:
            raise ApiError("validation_error", "Phase must be a number from 1 to 7.")
        event.phase = phase
        if phase >= 5 and event.handout_started_at is None:
            event.handout_started_at = now()

    if payload.get("start_handout") and event.handout_started_at is None:
        event.handout_started_at = now()
        event.phase = max(event.phase, 5)

    if payload.get("unlock_handout"):
        if not reason:
            raise ApiError("reason_required", "Give a reason to lift the handout lock.")
        event.handout_started_at = None

    event.save()
    after = event_payload(event, admin=True)
    action = (
        "event.start_handout"
        if before["handout_started_at"] is None and event.handout_started_at
        else "event.phase"
    )
    audit(
        event,
        action,
        table="event",
        record_id=event.id,
        staff=ctx.staff,
        device=ctx.device,
        before={k: before[k] for k in ("status", "phase", "handout_started_at", "gate_closed_at")},
        after={k: after[k] for k in ("status", "phase", "handout_started_at", "gate_closed_at")},
        reason=reason,
    )
    emit_event(event)
    return {"event": after}
