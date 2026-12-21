from django.core.management.base import BaseCommand

from apps.guests.models import Guest
from apps.guests.services import purge_guests

from ._helpers import pick_event


class Command(BaseCommand):
    help = "Delete guests past their delete_after date (30 days after the event by default). Audited."

    def add_arguments(self, parser):
        parser.add_argument("--event", default=None)
        parser.add_argument("--dry-run", action="store_true")

    def handle(self, *args, **options):
        event = pick_event(options["event"])
        if options["dry_run"]:
            from apps.core.timeutil import now

            due = Guest.objects.filter(event=event, delete_after__lte=now().date()).count()
            self.stdout.write(f"{due} guests would be deleted.")
            return
        count = purge_guests(event)
        self.stdout.write(self.style.SUCCESS(f"Deleted {count} guests."))
