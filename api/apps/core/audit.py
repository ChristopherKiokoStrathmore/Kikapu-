from typing import Any

from .models import AuditLog, Event


def audit(
    event: Event,
    action: str,
    *,
    table: str,
    record_id: Any,
    staff=None,
    device=None,
    before: Any = None,
    after: Any = None,
    reason: str = "",
) -> AuditLog:
    """Write one append-only audit row. Call inside the same transaction as the change it records."""
    return AuditLog.objects.create(
        event=event,
        actor_staff=staff,
        device=device,
        action=action,
        table=table,
        record_id=str(record_id),
        before=before,
        after=after,
        reason=reason or "",
    )
