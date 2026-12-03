from django.core.files.base import ContentFile
from django.core.management.base import BaseCommand, CommandError

from core.views.analytics_imports import parse_csv, sample_csv
from core.models.analytics import AnalyticsImportBatch
from core.models.accounts import User


class Command(BaseCommand):
    help = "Prepare an isolated 36-month analytics/predictive dataset without changing GIS, inventory or notifications."

    def add_arguments(self, parser):
        parser.add_argument("--cho-user-id", type=int)

    def handle(self, *args, **options):
        users = User.objects.filter(role=User.Role.CHO, is_active=True).order_by("pk")
        if options.get("cho_user_id"):
            users = users.filter(pk=options["cho_user_id"])
        user = users.first()
        if not user:
            raise CommandError("An active CHO account is required for the test import audit.")
        records = parse_csv(ContentFile(sample_csv().encode(), name="analytics_test.csv"), True)
        batch, created = AnalyticsImportBatch.objects.update_or_create(
            name="Dummy analytics test (36 months)", is_test=True,
            source_reference="Locally generated synthetic test data; not verified CHO reports",
            defaults={"records": records, "status": "ready", "uploaded_by": user},
        )
        self.stdout.write(f'Test dataset {"created" if created else "refreshed"}: ID {batch.pk}, {len(records)} rows, 3 diseases, 2 barangays. Live records unchanged.')
