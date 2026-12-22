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
    # The staff member's own (real) event. Differs from `event` only in practice mode, where `event` is the twin.
    home_event: Any = None

    @property
    def people_event(self) -> Any:
        """Where staff and phone labels live: always the real event, even in practice mode."""
        return self.home_event or self.event
