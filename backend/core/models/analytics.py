from django.conf import settings
from django.db import models
from django.db.models import Q


class AnalyticsVerificationScope(models.TextChoices):
    CHO_REPORT = "cho_report", "CHO report source"
    INTERNAL = "internal_validation", "Verified for internal validation"


class MedicineStockMovement(models.Model):
    class Kind(models.TextChoices):
        ADJUSTMENT = "adjustment", "Inventory adjustment"
        DISPENSE = "dispense", "Patient dispensing"
        DISPATCH = "dispatch", "Transfer dispatch"
        RECEIPT = "receipt", "Transfer receipt"

    facility = models.ForeignKey("Facility", on_delete=models.PROTECT)
    medicine = models.ForeignKey("Medicine", on_delete=models.PROTECT)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    kind = models.CharField(max_length=12, choices=Kind.choices)
    quantity_change = models.IntegerField()
    lot_snapshot = models.JSONField()
    reference_id = models.PositiveIntegerField(null=True)
    recorded_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["facility", "medicine", "recorded_at"])]


class StockAlert(models.Model):
    facility = models.ForeignKey("Facility", on_delete=models.PROTECT)
    variant_key = models.CharField(max_length=64)
    snapshot = models.JSONField()
    opened_at = models.DateTimeField(auto_now_add=True)
    resolved_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["facility", "variant_key"], condition=Q(resolved_at__isnull=True), name="unique_open_stock_alert"),
        ]


class StockRecommendationReview(models.Model):
    class Status(models.TextChoices):
        PENDING = "pending", "Pending pharmacist review"
        VERIFIED = "verified", "Verified by pharmacist"
        DISMISSED = "dismissed", "Dismissed"

    alert = models.ForeignKey(StockAlert, on_delete=models.PROTECT, related_name="recommendations")
    quantity = models.PositiveIntegerField()
    evidence = models.JSONField()
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.PENDING, db_index=True)
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    review_notes = models.TextField(blank=True)
    reviewed_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    replenishment_requests = models.ManyToManyField(
        "MedicineRequest", blank=True, related_name="restock_reviews",
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["alert"], condition=Q(status="pending"), name="unique_pending_restock_review"),
        ]


class DiseaseSurveillanceSignal(models.Model):
    class Status(models.TextChoices):
        UNUSUAL = "unusual", "Unusual Increase"
        REVIEW = "under_review", "Under Review"
        VERIFIED = "verified", "Verified Surveillance Alert"
        DISMISSED = "dismissed", "Dismissed"

    disease_id = models.PositiveIntegerField()
    disease_name = models.CharField(max_length=150)
    barangay = models.CharField(max_length=150)
    period = models.DateField()
    evidence = models.JSONField()
    status = models.CharField(max_length=16, choices=Status.choices, default=Status.UNUSUAL, db_index=True)
    detected_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["disease_id", "barangay", "period"], name="unique_monthly_disease_signal")]


class SurveillanceDecision(models.Model):
    signal = models.ForeignKey(DiseaseSurveillanceSignal, on_delete=models.PROTECT, related_name="decisions")
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    decision = models.CharField(max_length=16)
    notes = models.TextField()
    decided_at = models.DateTimeField(auto_now_add=True)


class DiseaseSourceApproval(models.Model):
    disease_id = models.PositiveIntegerField()
    barangay = models.CharField(max_length=150)
    fingerprint = models.CharField(max_length=64)
    source_reference = models.CharField(max_length=255)
    verification_scope = models.CharField(max_length=24, choices=AnalyticsVerificationScope.choices, default=AnalyticsVerificationScope.CHO_REPORT)
    approved_observations = models.JSONField(default=list, blank=True)
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reviewed_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["disease_id", "barangay", "fingerprint"], name="unique_disease_source_approval")]


class DiseaseMedicineAssociation(models.Model):
    class Status(models.TextChoices):
        APPROVED = "approved", "Approved"
        REVOKED = "revoked", "Revoked"

    disease_id = models.PositiveIntegerField()
    medicine = models.ForeignKey("Medicine", on_delete=models.PROTECT)
    variant_key = models.CharField(max_length=64)
    association_type = models.CharField(max_length=80)
    usage_factor = models.DecimalField(max_digits=8, decimal_places=4, null=True)
    evidence_reference = models.CharField(max_length=255)
    usage_assumptions = models.TextField(blank=True)
    status = models.CharField(max_length=8, choices=Status.choices)
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reviewed_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["disease_id", "variant_key"], name="unique_disease_medicine_variant")]


class AnalyticsPlanningPolicy(models.Model):
    values = models.JSONField()
    allow_internal_validation_forecasts = models.BooleanField(default=False)
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.SET_NULL)
    reason = models.CharField(max_length=500)
    created_at = models.DateTimeField(auto_now_add=True)


class AnalyticsImportBatch(models.Model):
    """Explicitly separate test uploads from audited live GIS imports."""
    name = models.CharField(max_length=150)
    is_test = models.BooleanField(default=True, db_index=True)
    source_reference = models.CharField(max_length=255)
    verification_scope = models.CharField(max_length=24, choices=AnalyticsVerificationScope.choices, default=AnalyticsVerificationScope.CHO_REPORT)
    records = models.JSONField()
    review_state = models.JSONField(default=dict, blank=True)
    status = models.CharField(max_length=12, default="ready")
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)
