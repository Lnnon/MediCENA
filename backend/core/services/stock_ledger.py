import hashlib
import json

from core.models.analytics import MedicineStockMovement
from core.services.medicine_stock import formulation_key


def stock_variant(medicine):
    return hashlib.sha256(json.dumps(formulation_key(medicine)).encode()).hexdigest()


def lot_snapshot(medicine):
    return {
        "name": medicine.name,
        "form": medicine.medicine_type,
        "strength": medicine.dosage,
        "batch": medicine.batch_number,
        "issued": medicine.issued_date.isoformat() if medicine.issued_date else None,
        "expires": medicine.expiry_date.isoformat() if medicine.expiry_date else None,
    }


def record_stock(inventory, quantity_change, kind, actor, reference_id=None):
    if quantity_change:
        MedicineStockMovement.objects.create(
            facility_id=inventory.facility_id,
            medicine=inventory.medicine,
            quantity_change=quantity_change,
            kind=kind,
            actor=actor,
            lot_snapshot=lot_snapshot(inventory.medicine),
            reference_id=reference_id,
        )
