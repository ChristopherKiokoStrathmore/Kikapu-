from django.core.management.base import CommandError

from apps.core.models import Event


def pick_event(event_id: str | None) -> Event:
    if event_id:
        event = Event.objects.filter(id=event_id).first()
        if event is None:
            raise CommandError(f"No event with id {event_id}.")
        return event
    event = Event.objects.current()
    if event is None:
        raise CommandError("No event yet. Run create_event first.")
    return event
