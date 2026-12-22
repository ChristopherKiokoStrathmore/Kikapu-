import secrets

from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from apps.accounts.models import Role, Staff
from apps.accounts.staff_admin import DEFAULT_PIN, make_staff
from apps.registry.models import Household
from apps.registry.normalise import InvalidPhone, normalise_phone, try_normalise_phone

from ._helpers import pick_event


class Command(BaseCommand):
    help = "Create a staff member who signs in with their phone number and PIN. Prints the PIN once."

    def add_arguments(self, parser):
        parser.add_argument(
            "--phone", required=True, help="Their own mobile number; they sign in with it, e.g. 0712345678"
        )
        parser.add_argument("--name", required=True)
        parser.add_argument("--role", required=True, choices=list(Role.values))
        parser.add_argument(
            "--deacon", action="store_true", help="A named deacon (can vouch, merge, confirm)"
        )
        parser.add_argument("--pin", default=None, help="4 to 6 digits; generated when left out")
        parser.add_argument(
            "--default-pin",
            action="store_true",
            help="PIN 1234, which they must change at first sign-in (as the Staff screen does)",
        )
        parser.add_argument(
            "--own-household", default=None, help="Phone number or church ID of their own house"
        )
        parser.add_argument("--event", default=None)

    @transaction.atomic
    def handle(self, *args, **options):
        event = pick_event(options["event"])
        try:
            code = normalise_phone(options["phone"])
        except InvalidPhone as error:
            raise CommandError(f"--phone is not a valid mobile number: {error}") from None
        if options["default_pin"] and options["pin"]:
            raise CommandError("Use --pin or --default-pin, not both.")
        pin = DEFAULT_PIN if options["default_pin"] else options["pin"] or f"{secrets.randbelow(10**4):04d}"
        if not pin.isdigit() or not 4 <= len(pin) <= 6:
            raise CommandError("--pin must be 4 to 6 digits.")
        if Staff.objects.filter(event=event, staff_code=code).exists():
            raise CommandError(f"A staff member with phone {code} already exists for this event.")
        staff = make_staff(
            event,
            code,
            options["name"],
            options["role"],
            options["deacon"],
            pin,
            must_change=bool(options["default_pin"]),
        )
        if options["own_household"]:
            key = try_normalise_phone(options["own_household"]) or options["own_household"].strip().upper()
            staff.own_household = Household.objects.filter(event=event, key=key).first()
            if staff.own_household is None:
                self.stdout.write(
                    self.style.WARNING("Own household not registered yet: set it in Django admin later.")
                )
            else:
                staff.save(update_fields=["own_household", "updated_at"])
        if options["default_pin"]:
            self.stdout.write(self.style.SUCCESS(f"Created {staff}. PIN 1234, must change at first sign-in."))
        else:
            self.stdout.write(
                self.style.SUCCESS(f"Created {staff}. PIN: {pin} (shown once; hand it over privately)")
            )
