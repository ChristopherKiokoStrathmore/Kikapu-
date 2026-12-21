import re

from django.core.management.base import BaseCommand, CommandError

from apps.accounts.models import Device

from ._helpers import pick_event


class Command(BaseCommand):
    help = 'Create a phone label, for example --label "Desk 3" --short-code D3.'

    def add_arguments(self, parser):
        parser.add_argument("--label", required=True)
        parser.add_argument(
            "--short-code", required=True, help="1 to 3 letters or digits, used in church IDs"
        )
        parser.add_argument("--event", default=None)

    def handle(self, *args, **options):
        event = pick_event(options["event"])
        code = options["short_code"].strip().upper()
        if not re.fullmatch(r"[A-Z0-9]{1,3}", code):
            raise CommandError("--short-code must be 1 to 3 letters or digits.")
        device, created = Device.objects.get_or_create(
            event=event, label=options["label"].strip(), defaults={"short_code": code}
        )
        verb = "Created" if created else "Already there:"
        self.stdout.write(self.style.SUCCESS(f"{verb} {device.label} ({device.short_code})"))
