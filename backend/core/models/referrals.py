"""Referrals models for the core app."""

from django.db import models
from core.models.facilities import Facility
from core.models.patients import PatientProfile
from core.models.accounts import User


ACTIVE_REFERRAL_STATUSES = ("pending", "seen", "accepted")


class Referral(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending"
        SEEN = "seen", "Seen"
        ACCEPTED = "accepted", "Accepted"
        COMPLETED = "completed", "Completed"
        CANCELLED = "cancelled", "Cancelled"
        REJECTED = "rejected", "Rejected"

    patient = models.ForeignKey(PatientProfile, on_delete=models.CASCADE, related_name="referrals")
    referred_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="created_referrals")
    source_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="outgoing_referrals")
    destination_facility = models.ForeignKey(Facility, on_delete=models.PROTECT, related_name="incoming_referrals")
    assigned_doctor = models.ForeignKey(
        User,
        on_delete=models.SET_NULL,
        related_name="assigned_referrals",
        null=True,
        blank=True,
        limit_choices_to={"role": User.Role.DOCTOR},
    )
    specialty = models.CharField(max_length=100, blank=True)
    reason = models.TextField()
    chief_complaints = models.JSONField(default=list, blank=True)
    medical_history = models.TextField(blank=True)
    weight = models.CharField(max_length=40, blank=True)
    temperature = models.CharField(max_length=40, blank=True)
    blood_pressure = models.CharField(max_length=40, blank=True)
    oxygen_saturation = models.CharField(max_length=40, blank=True)
    height = models.CharField(max_length=40, blank=True)
    respiration_rate = models.CharField(max_length=40, blank=True)
    cardiac_rate = models.CharField(max_length=40, blank=True)
    ekonsult_encounter = models.CharField(max_length=10, default="No")
    visit_number = models.CharField(max_length=40, blank=True)
    profiled_at_bhs = models.CharField(max_length=10, default="No")
    other_diagnosis = models.TextField(blank=True)
    call_taken_by = models.CharField(max_length=120, blank=True)
    purok_fid = models.IntegerField(null=True, blank=True)
    purok_name = models.CharField(max_length=150, blank=True)
    status = models.CharField(max_length=20, choices=Status.choices, default=Status.PENDING)
    is_walk_in = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["patient"],
                condition=models.Q(is_walk_in=True, status__in=ACTIVE_REFERRAL_STATUSES),
                name="one_active_opd_walk_in_per_patient",
            ),
        ]

    def __str__(self):
        return f"Referral #{self.pk} for {self.patient}"


class Consultation(models.Model):
    referral = models.ForeignKey(Referral, on_delete=models.CASCADE, related_name="consultations")
    doctor = models.ForeignKey(User, on_delete=models.PROTECT, related_name="consultations")
    diagnosis = models.TextField()
    treatment_plan = models.TextField()
    subjective = models.TextField(blank=True)
    objective = models.TextField(blank=True)
    assessment = models.TextField(blank=True)
    disposition = models.CharField(max_length=120, blank=True)
    certificate_purpose = models.CharField(max_length=255, blank=True)
    certificate_request_purpose = models.CharField(max_length=255, blank=True)
    certificate_recommendations = models.TextField(blank=True)
    certificate_issued_at = models.DateTimeField(null=True, blank=True)
    consulted_at = models.DateTimeField(auto_now_add=True)

    def __str__(self):
        return f"Consultation #{self.pk}"


class ReferralVitalSign(models.Model):
    class Source(models.TextChoices):
        BHC = "bhc", "BHC"
        OPD = "opd", "OPD"

    referral = models.ForeignKey(Referral, on_delete=models.CASCADE, related_name="vital_signs")
    source = models.CharField(max_length=3, choices=Source.choices)
    recorded_by = models.ForeignKey(User, on_delete=models.PROTECT, related_name="recorded_vital_signs")
    recorded_at = models.DateTimeField()
    is_legacy = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    blood_pressure = models.CharField(max_length=40, blank=True)
    temperature = models.CharField(max_length=40, blank=True)
    oxygen_saturation = models.CharField(max_length=40, blank=True)
    cardiac_rate = models.CharField(max_length=40, blank=True)
    respiration_rate = models.CharField(max_length=40, blank=True)
    weight = models.CharField(max_length=40, blank=True)
    height = models.CharField(max_length=40, blank=True)

    class Meta:
        ordering = ("recorded_at", "id")


class Prescription(models.Model):
    class Dosage(models.TextChoices):
        DROPS = "drops", "Drops"
        SYRUP = "syrup", "Syrup"
        CAPSULE = "capsule", "Capsule"
        TABLET = "tablet", "Tablet"

    consultation = models.ForeignKey(Consultation, on_delete=models.CASCADE, related_name="prescriptions")
    medicine_name = models.CharField(max_length=150)
    dosage = models.CharField(max_length=10, choices=Dosage.choices)
    dose = models.CharField(max_length=100)
    frequency = models.CharField(max_length=120)
    duration = models.CharField(max_length=100)
    quantity = models.PositiveIntegerField()
    dispensed_at = models.DateTimeField(null=True, blank=True)
    dispensed_by = models.ForeignKey(User, on_delete=models.PROTECT, null=True, blank=True, related_name="dispensed_prescriptions")
    dispensed_medicine = models.ForeignKey("Medicine", on_delete=models.PROTECT, null=True, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
