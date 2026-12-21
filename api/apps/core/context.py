import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Any


@dataclass
class Ctx:
    """Who is doing what, where and when. Passed to every service function."""

    event: Any
    staff: Any
    device: Any
    at: datetime  # when it happened: corrected device time from the outbox, or server time online
    action_id: uuid.UUID | None = None
