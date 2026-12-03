from django.conf import settings
from core.models.analytics import AnalyticsImportBatch, AnalyticsPlanningPolicy, AnalyticsVerificationScope, DiseaseSourceApproval


def internal_validation_enabled():
    if settings.DEBUG and settings.ANALYTICS_INTERNAL_VALIDATION_ENABLED:
        return True
    return bool(AnalyticsPlanningPolicy.objects.order_by("-pk").values_list(
        "allow_internal_validation_forecasts", flat=True,
    ).first())


def usage_batches():
    batches = AnalyticsImportBatch.objects.filter(is_test=False, status="applied")
    if not internal_validation_enabled():
        batches = batches.exclude(verification_scope=AnalyticsVerificationScope.INTERNAL)
    return batches


def history_notice():
    if DiseaseSourceApproval.objects.filter(verification_scope=AnalyticsVerificationScope.INTERNAL).exists():
        return "Historical data verified for internal validation. Generated observations; not official CHO reports."
    return ""


def first_complete_history_month(barangay="", disease_id=None):
    approvals = DiseaseSourceApproval.objects.filter(verification_scope=AnalyticsVerificationScope.INTERNAL)
    if barangay:
        approvals = approvals.filter(barangay__iexact=barangay)
    if disease_id:
        approvals = approvals.filter(disease_id=disease_id)
    starts = [min(row["month"] for row in observations) for observations in approvals.values_list("approved_observations", flat=True) if observations]
    # All selected series need to cover the start of the training window.
    return max(starts) if starts else None
