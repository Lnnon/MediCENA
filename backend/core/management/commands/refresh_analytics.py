from django.core.management.base import BaseCommand

from core.analytics.surveillance_service import refresh_surveillance


class Command(BaseCommand):
    help = "Screen recorded disease totals and refresh deduplicated BHC stock alerts and pharmacist reviews."

    def handle(self, *args, **options):
        result = refresh_surveillance()
        self.stdout.write(", ".join(f"{name}: {value}" for name, value in result.items()))
