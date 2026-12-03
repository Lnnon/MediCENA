from datetime import timedelta

from django.core.cache import cache
from django.db.models import Q
from django.utils import timezone

from core.models.accounts import User
from core.models.facilities import Facility
from core.models.medicines import MedicineInventory
from core.models.notifications import SystemNotification
from core.services.notifications import create_notification


def inventory_expiry_recipients():
    return User.objects.filter(is_active=True).filter(
        Q(role=User.Role.BHC, staff_profile__facility__facility_type=Facility.FacilityType.BHC)
        | Q(role=User.Role.PHARMACIST, staff_profile__facility__facility_type=Facility.FacilityType.CHO)
    ).select_related("staff_profile")


def notify_expiring_medicine_lots(recipient, facility_id):
    today = timezone.localdate()
    lots = MedicineInventory.objects.filter(
        facility_id=facility_id, quantity__gt=0,
        medicine__expiry_date__range=(today, today + timedelta(days=30)),
    ).select_related("medicine")
    for lot in lots:
        medicine = lot.medicine
        days = (medicine.expiry_date - today).days
        milestone = 7 if days <= 7 else 30
        expiry = "Expires today" if days == 0 else f"Expires in {days} {'day' if days == 1 else 'days'}"
        formulation = " ".join(filter(None, (medicine.name, medicine.dosage, medicine.medicine_type)))
        create_notification(
            recipient, notification_type=SystemNotification.NotificationType.MEDICINE, title="Expiring Soon",
            message=f"{formulation} · MED-{lot.pk} · {lot.quantity:,} units · {expiry} ({medicine.expiry_date:%Y-%m-%d}).",
            target_page="inventory", object_type="inventory_expiry", object_id=lot.pk,
            deduplication_key=f"inventory_expiry:{lot.pk}:{medicine.expiry_date.isoformat()}:{milestone}", send_sms=False,
        )


def check_inventory_expiry_on_poll(user):
    if not user.is_authenticated or user.role not in {User.Role.BHC, User.Role.PHARMACIST}:
        return
    profile = getattr(user, "staff_profile", None)
    facility_type = Facility.FacilityType.BHC if user.role == User.Role.BHC else Facility.FacilityType.CHO
    if not profile or not profile.facility_id or profile.facility.facility_type != facility_type:
        return
    key = f"medicine-expiry-scan:{user.pk}:{profile.facility_id}:{timezone.localdate()}"
    if cache.get(key):
        return
    notify_expiring_medicine_lots(user, profile.facility_id)
    cache.set(key, True, timeout=60)
