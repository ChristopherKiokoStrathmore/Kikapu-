from django.core.management.base import BaseCommand

from apps.sms.services import BATCH, send_outbox

from ._helpers import pick_event


class Command(BaseCommand):
    help = "Send queued follow-up texts in a batch (never while the event is live). Use --dry-run first."

    def add_arguments(self, parser):
        parser.add_argument("--event", default=None)
        parser.add_argument("--dry-run", action="store_true")
        parser.add_argument("--batch", type=int, default=BATCH)

    def handle(self, *args, **options):
        event = pick_event(options["event"])
        result = send_outbox(event, dry_run=options["dry_run"], batch=options["batch"])
        self.stdout.write(str(result))
