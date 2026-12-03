"""Medicines models for the core app."""

from pathlib import Path
from uuid import uuid4

from django.conf import settings
from django.core.files.storage import FileSystemStorage
from django.db import models
from django.utils.deconstruct import deconstructible
from django.utils.functional import cached_property
from django.utils import timezone
from core.models.facilities import Facility
from core.models.patients import PatientProfile
from core.models.accounts import User


class MedicineCatalogEntry(models.Model):
    name = models.CharField(max_length=150, unique=True)
    category = models.CharField(max_length=80)
    reference_presentations = models.JSONField(default=list)

    class Meta:
        ordering = ("id",)


class Medicine(models.Model):
    name = models.CharField(max_length=150)
    category = models.CharField(max_length=80, blank=True)
    medicine_type = models.CharField(max_length=50, blank=True)
    dosage = models.CharField(max_length=100, blank=True)
    issued_date = models.DateField(null=True, blank=True)
    expiry_date = models.DateField(null=True, blank=True)
    batch_number = models.CharField(max_length=80, blank=True, default="")
    description = models.TextField(blank=True)

    def __str__(self):
        return self.name


class MedicineInventory(models.Model):
    facility = models.ForeignKey(Facility, on_delete=models.CASCADE, related_name="medicine_inventory")
    medicine = models.ForeignKey(Medicine, on_delete=models.CASCADE, related_name="inventory_records")
    created_by = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="created_medicine_inventory",
        null=True,
        blank=True,
    )
    quantity = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["facility", "medicine"], name="unique_facility_medicine")
        ]

    def __str__(self):
        return f"{self.medicine} at {self.facility}"


class MedicineLotCheck(models.Model):
    class Action(models.TextChoices):
        REVIEW = "review", "Marked as reviewed"
        ADJUST = "adjust", "Stock adjustment"
        REMOVE = "remove", "Removed from usable stock"

    inventory = models.ForeignKey(MedicineInventory, on_delete=models.PROTECT, related_name="lot_checks")
    actor = models.ForeignKey(User, on_delete=models.PROTECT, related_name="medicine_lot_checks")
    submission_id = models.UUIDField()
    action = models.CharField(max_length=10, choices=Action.choices)
    quantity_before = models.PositiveIntegerField()
    quantity_after = models.PositiveIntegerField()
    reason = models.CharField(max_length=500, blank=True)
    lot = models.JSONField()
    recorded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-id",)
        constraints = [models.UniqueConstraint(fields=["inventory", "submission_id"], name="unique_inventory_check_submission")]


class PatientMedicineReferralBatch(models.Model):
    created_at = models.DateTimeField(default=timezone.now, editable=False)
    submission_id = models.UUIDField(null=True, blank=True, unique=True)

    def __str__(self):
        return f"MRB-{self.pk}"


class MedicineRequest(models.Model):
    class Status(models.TextChoices):
        REQUESTED = "requested", "Requested"
        APPROVED = "approved", "Approved"
        DISPATCHED = "dispatched", "Dispatched"
        RELEASED = "released", "Released"
        DECLINED = "declined", "Declined"

    class DeclineReason(models.TextChoices):
        OUT_OF_STOCK = "out_of_stock", "Out of stock"
        CANCELLED = "cancelled", "Cancelled"

    dispatched_at = models.DateTimeField(null=True, blank=True)
    received_at = models.DateTimeField(null=True, blank=True)
    dispatch_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, null=True, blank=True, related_name="medicine_dispatches")
    dispatched_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="medicine_dispatches")
    received_by = models.ForeignKey(User, on_delete=models.SET_NULL, null=True, blank=True, related_name="medicine_receipts")

    requested_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="medicine_requests")
    patient = models.ForeignKey(
        PatientProfile,
        on_delete=models.CASCADE,
        related_name="medicine_requests",
        null=True,
        blank=True,
    )
    patient_request = models.OneToOneField(
        "PatientMedicineRequest", on_delete=models.CASCADE, null=True, blank=True, related_name="pharmacy_request",
    )
    referral_batch = models.ForeignKey(PatientMedicineReferralBatch, on_delete=models.PROTECT, null=True, blank=True, related_name="referrals")
    medicine = models.ForeignKey(Medicine, on_delete=models.PROTECT, null=True, blank=True, related_name="requests")
    reviewed_medicine = models.JSONField(default=dict, blank=True)
    selected_medicine = models.ForeignKey(Medicine, on_delete=models.PROTECT, null=True, blank=True, related_name="accepted_pharmacy_referrals")
    source_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="medicine_requests")
    quantity = models.PositiveIntegerField()
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.REQUESTED)
    decline_reason = models.CharField(max_length=20, choices=DeclineReason.choices, blank=True, default="")
    decline_notes = models.CharField(max_length=1000, blank=True, default="")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["source_facility", "status"], name="medicine_request_fac_status")]
        constraints = [models.CheckConstraint(
            condition=models.Q(medicine__isnull=False) | (models.Q(patient_request__isnull=False) & ~models.Q(reviewed_medicine={})),
            name="medicine_request_catalog_or_review",
        )]

    @property
    def requested_medicine_name(self):
        return self.reviewed_medicine.get("name") or self.medicine.name

    def __str__(self):
        target = self.patient or self.source_facility
        return f"{self.quantity} {self.requested_medicine_name} for {target}"


@deconstructible
class SupplyReceiptStorage(FileSystemStorage):
    def _database(self):
        from core.services.upload_storage import DatabaseUploadStorage
        return DatabaseUploadStorage(prefix="private_media")

    def _open(self, name, mode="rb"):
        return self._database().open(name, mode) if settings.DATABASE_UPLOADS_ENABLED else super()._open(name, mode)

    def _save(self, name, content):
        return self._database()._save(name, content) if settings.DATABASE_UPLOADS_ENABLED else super()._save(name, content)

    def exists(self, name):
        return self._database().exists(name) if settings.DATABASE_UPLOADS_ENABLED else super().exists(name)

    def size(self, name):
        return self._database().size(name) if settings.DATABASE_UPLOADS_ENABLED else super().size(name)

    def delete(self, name):
        return self._database().delete(name) if settings.DATABASE_UPLOADS_ENABLED else super().delete(name)

    @cached_property
    def base_location(self):
        return str(settings.PRIVATE_MEDIA_ROOT)

    def url(self, name):
        raise ValueError("Supply receipt files are available through the authenticated download endpoint.")


def supply_receipt_path(instance, filename):
    return f"supply_receipts/{instance.request_id}/{uuid4().hex}{Path(filename).suffix.lower()}"


class MedicineSupplyReceipt(models.Model):
    class Discrepancy(models.TextChoices):
        QUANTITY = "quantity", "Quantity mismatch"
        DAMAGE = "damage", "Damaged stock"
        BATCH = "batch", "Wrong batch or medicine"

    request = models.ForeignKey(MedicineRequest, on_delete=models.PROTECT, related_name="receipt_records")
    actual_quantity = models.PositiveIntegerField()
    proof = models.FileField(storage=SupplyReceiptStorage(), upload_to=supply_receipt_path, blank=True)
    discrepancy_reason = models.CharField(max_length=16, choices=Discrepancy.choices, blank=True)
    notes = models.CharField(max_length=1000, blank=True)
    submitted_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="supply_receipts_submitted")
    submitted_at = models.DateTimeField(auto_now_add=True)
    reviewed_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name="supply_receipts_reviewed")
    reviewed_at = models.DateTimeField(null=True, blank=True)
    review_notes = models.CharField(max_length=1000, blank=True)

    class Meta:
        ordering = ("-id",)
        constraints = [
            models.UniqueConstraint(fields=["request"], condition=models.Q(discrepancy_reason=""), name="supply_receipt_confirmed_once"),
            models.UniqueConstraint(fields=["request"], condition=~models.Q(discrepancy_reason="") & models.Q(reviewed_at__isnull=True), name="supply_receipt_one_open_discrepancy"),
        ]


class PatientMedicineDistribution(models.Model):
    request = models.ForeignKey("PatientMedicineRequest", on_delete=models.SET_NULL, null=True, blank=True, related_name="distributions")
    patient = models.ForeignKey(PatientProfile, on_delete=models.CASCADE, related_name="medicine_distributions")
    medicine = models.ForeignKey(Medicine, on_delete=models.PROTECT, related_name="patient_distributions")
    facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="patient_medicine_distributions")
    distributed_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="patient_medicine_distributions")
    quantity = models.PositiveIntegerField()
    instructions = models.TextField(blank=True)
    notes = models.TextField(blank=True)
    distributed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("-distributed_at",)
        indexes = [models.Index(fields=["facility", "distributed_at"], name="medicine_dispense_fac_date")]

    def __str__(self):
        return f"{self.quantity} {self.medicine} for {self.patient}"


class PatientMedicineRequestBatch(models.Model):
    created_at = models.DateTimeField(default=timezone.now, editable=False)

    def __str__(self):
        return f"PMB-{self.pk}"


class PatientMedicineRequest(models.Model):
    class Status(models.TextChoices):
        WALK_IN = "walk_in", "Walk In"
        REQUESTED = "requested", "Requested"
        SEEN = "seen", "Seen"
        AVAILABLE = "available", "Available"
        NOT_AVAILABLE = "not_available", "Not Available"
        NOT_AVAILABLE_AT_BHC = "not_available_at_bhc", "Not Available at BHC"
        REFERRED = "referred", "Referred to CHO Pharmacy"
        READY_TO_GET = "ready_to_get", "Ready to Get"
        RECEIVED = "received", "Received"

    patient = models.ForeignKey(PatientProfile, on_delete=models.CASCADE, related_name="patient_medicine_requests")
    requested_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="patient_medicine_requests")
    bhc_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="patient_medicine_requests")
    batch = models.ForeignKey(PatientMedicineRequestBatch, on_delete=models.PROTECT, null=True, blank=True, related_name="items")
    medicine_name = models.CharField(max_length=150, default="Prescription request", blank=True)
    medicine_type = models.CharField(max_length=100, blank=True)
    dosage = models.CharField(max_length=100, blank=True)
    quantity = models.PositiveIntegerField(default=1)
    prescription = models.FileField(upload_to="patient_prescriptions/", blank=True)
    accepted_bhc_medicine = models.ForeignKey(Medicine, on_delete=models.PROTECT, null=True, blank=True, related_name="accepted_bhc_requests")
    accepted_bhc_quantity = models.PositiveIntegerField(null=True, blank=True)
    notes = models.TextField(blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.REQUESTED)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ("-created_at",)

    def __str__(self):
        return f"{self.quantity} {self.medicine_name} requested by {self.patient}"
