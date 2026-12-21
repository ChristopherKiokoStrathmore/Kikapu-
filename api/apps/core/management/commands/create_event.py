from datetime import date

from django.core.management.base import BaseCommand, CommandError

from apps.core.models import Event
from apps.stock.services import seed_defaults


class Command(BaseCommand):
    help = "Create an event (for example a food day) with the default stock items and recipes."

    def add_arguments(self, parser):
        parser.add_argument("--name", required=True)
        parser.add_argument("--date", required=True, help="YYYY-MM-DD")
        parser.add_argument("--live", action="store_true", help="Set the event live straight away.")
        parser.add_argument("--large-cutoff", type=int, default=None)

    def handle(self, *args, **options):
        try:
            day = date.fromisoformat(options["date"])
        except ValueError as exc:
            raise CommandError("--date must look like 2026-12-25") from exc
        settings = {}
        if options["large_cutoff"]:
            settings["large_cutoff"] = options["large_cutoff"]
        event = Event.objects.create(
            name=options["name"],
            date=day,
            status=Event.Status.LIVE if options["live"] else Event.Status.SETUP,
            settings=settings,
        )
        seed_defaults(event)
        self.stdout.write(self.style.SUCCESS(f"Created {event} with id {event.id}"))
