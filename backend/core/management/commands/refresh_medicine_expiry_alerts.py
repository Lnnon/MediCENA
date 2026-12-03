from django.core.management.base import BaseCommand

from core.services.medicine_expiry import inventory_expiry_recipients, notify_expiring_medicine_lots


class Command(BaseCommand):
    help = "Create in-app 30-day and 7-day expiry reminders for staff at each inventory facility."

    def handle(self, *args, **options):
        count = 0
        for recipient in inventory_expiry_recipients().iterator():
            notify_expiring_medicine_lots(recipient, recipient.staff_profile.facility_id)
            count += 1
        self.stdout.write(f"Checked medicine lots for {count} staff accounts.")
