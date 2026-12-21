from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django_otp.plugins.otp_totp.models import TOTPDevice


class Command(BaseCommand):
    help = "Add an authenticator app (TOTP) to a Django admin user. Prints the otpauth link once."

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True)

    def handle(self, *args, **options):
        user = get_user_model().objects.filter(username=options["username"]).first()
        if user is None or not user.is_staff:
            raise CommandError("No Django admin user with that username. Run createsuperuser first.")
        device = TOTPDevice.objects.create(user=user, name="authenticator", confirmed=True)
        self.stdout.write(self.style.SUCCESS("Scan this link into an authenticator app, then forget it:"))
        self.stdout.write(device.config_url)
