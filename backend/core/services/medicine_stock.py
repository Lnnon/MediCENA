from django.db.models import F, Q
from django.db.models.functions import Trim
from django.utils import timezone

from core.models.facilities import Facility
from core.models.medicines import MedicineInventory
from core.models.accounts import StaffProfile, User


def pharmacy_facility(user):
    try:
        facility = user.staff_profile.facility
    except StaffProfile.DoesNotExist:
        facility = Facility.objects.filter(facility_type=Facility.FacilityType.CHO).first()
    return facility if facility and facility.facility_type == Facility.FacilityType.CHO else None


def supply_receipt_pharmacy_id(supply):
    if supply.dispatch_facility_id:
        return supply.dispatch_facility_id
    # Some older dispatches have no sender on record. Route them only when one pharmacy is identifiable.
    facilities = list(StaffProfile.objects.filter(
        user__role=User.Role.PHARMACIST, user__is_active=True, facility__facility_type=Facility.FacilityType.CHO,
    ).order_by("facility_id").values_list("facility_id", flat=True).distinct()[:2])
    return facilities[0] if len(facilities) == 1 else None


def formulation_key(medicine):
    name = medicine.name.strip().casefold()
    form = medicine.medicine_type.strip().casefold()
    strength = "".join(medicine.dosage.casefold().split())
    # Older entries with an incomplete formulation can only match their own inventory row.
    return (name, form, strength) if name and form and strength else (medicine.pk,)


def available_medicine_lots(facility):
    return MedicineInventory.objects.filter(facility=facility, quantity__gt=0).filter(
        Q(medicine__expiry_date__gte=timezone.localdate()) | Q(medicine__expiry_date__isnull=True),
    ).select_related("medicine")


def lock_matching_pharmacy_lots(facility, medicine):
    key = formulation_key(medicine)
    lots = available_medicine_lots(facility)
    if len(key) == 1:
        lots = lots.filter(medicine=medicine)
    else:
        lots = lots.alias(stock_name=Trim("medicine__name"), stock_form=Trim("medicine__medicine_type")).filter(
            stock_name__iexact=medicine.name.strip(), stock_form__iexact=medicine.medicine_type.strip(),
        )
    # Use a consistent lock order even when the selected lot changes.
    return [lot for lot in lots.order_by("pk").select_for_update(of=("self",)) if formulation_key(lot.medicine) == key]


def preferred_pharmacy_lot(lots, quantity):
    return min(
        (lot for lot in lots if lot.quantity >= quantity),
        key=lambda lot: (lot.medicine.expiry_date is None, lot.medicine.expiry_date, lot.pk),
        default=None,
    )


def decrement_stock(inventory_id, quantity):
    """Apply a stock reduction only if the row still has enough units."""
    return MedicineInventory.objects.filter(pk=inventory_id, quantity__gte=quantity).update(
        quantity=F("quantity") - quantity,
    )
