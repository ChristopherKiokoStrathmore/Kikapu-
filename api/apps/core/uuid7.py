"""UUIDv7 (time-ordered) for rows the server creates. Phones generate their own for offline rows."""

import os
import time
import uuid


def uuid7() -> uuid.UUID:
    ms = time.time_ns() // 1_000_000
    raw = bytearray(ms.to_bytes(6, "big") + os.urandom(10))
    raw[6] = (raw[6] & 0x0F) | 0x70  # version 7
    raw[8] = (raw[8] & 0x3F) | 0x80  # RFC 4122 variant
    return uuid.UUID(bytes=bytes(raw))


def derived_uuid(parent: uuid.UUID | str, name: str) -> uuid.UUID:
    """A stable child id, so a replayed batch action creates the same child rows."""
    return uuid.uuid5(uuid.UUID(str(parent)), name)
