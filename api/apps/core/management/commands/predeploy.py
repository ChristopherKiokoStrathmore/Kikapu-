from django.core.management import call_command
from django.core.management.base import BaseCommand


class Command(BaseCommand):
    help = "Run before each deploy: migrate, then create the cache table used by the rate limits."

    def handle(self, *args, **options):
        call_command("migrate", interactive=False)
        call_command("createcachetable")
        self.stdout.write(self.style.SUCCESS("Ready to deploy."))
