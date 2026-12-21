"""The sync feed.

A plain bigserial can commit out of order: transaction A takes id 10, transaction B takes id 11 and
commits first, a phone syncs and moves its cursor to 11, then A commits id 10 and the phone never sees
it. To prevent that, every transaction takes ``pg_advisory_xact_lock`` for its event before inserting
ChangeLog rows. The lock is held until commit, so change-log ids become visible in order. Writes are a
few per second on the day, so serialising them is cheap. See docs/decisions.md D29.
"""

import uuid
from collections.abc import Iterable
from typing import Any

from django.db import connection

from .models import ChangeLog, Event

LOCK_NAMESPACE = 7311  # arbitrary constant: "Kikapu change feed"

ALL_ROLES = ("desk", "lorry", "gate", "admin")


def event_lock_key(event_id: uuid.UUID | str) -> int:
    return int.from_bytes(uuid.UUID(str(event_id)).bytes[:4], "big", signed=True)


def lock_feed(event_id: uuid.UUID | str) -> None:
    if not connection.in_atomic_block:
        raise RuntimeError("ChangeLog writes must run inside transaction.atomic()")
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s, %s)", [LOCK_NAMESPACE, event_lock_key(event_id)])


def emit(
    event: Event,
    entity: str,
    entity_id: Any,
    payload: dict[str, Any],
    roles: Iterable[str],
    op: str = "upsert",
) -> ChangeLog:
    lock_feed(event.id)
    return ChangeLog.objects.create(
        event=event, entity=entity, entity_id=str(entity_id), op=op, roles=list(roles), payload=payload
    )


def head(event: Event) -> int:
    last = ChangeLog.objects.filter(event=event).order_by("-id").values_list("id", flat=True).first()
    return int(last or 0)
