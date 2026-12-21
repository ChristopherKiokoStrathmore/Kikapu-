"""Transaction-scoped advisory locks, released at commit or rollback.

Namespaces (the first key of the two-key form) are fixed constants so locks never collide:
7311 change feed (changelog.py), 7313 guest slip numbers. Action ids use the one-key form, which Postgres keeps
in a separate key space from the two-key form.
"""

import uuid

from django.db import connection

SLIP_NAMESPACE = 7313


def _require_atomic() -> None:
    if not connection.in_atomic_block:
        raise RuntimeError("Advisory locks must be taken inside transaction.atomic()")


def lock_slip(slip_number: int) -> None:
    """Serialises everything that touches one slip number: registering it, and ticking its pack."""
    _require_atomic()
    with connection.cursor() as cursor:
        cursor.execute(
            "SELECT pg_advisory_xact_lock(%s, %s)", [SLIP_NAMESPACE, int(slip_number) % 2_000_000_000]
        )


def lock_action(action_id: uuid.UUID) -> None:
    """Serialises two requests carrying the same outbox action (a retry while the first is still running)."""
    _require_atomic()
    key = int.from_bytes(action_id.bytes[8:], "big", signed=True)
    with connection.cursor() as cursor:
        cursor.execute("SELECT pg_advisory_xact_lock(%s)", [key])
