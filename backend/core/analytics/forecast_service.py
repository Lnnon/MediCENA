"""Recorded-data forecasts; no clinical conversion factors, fabricated observations, or random numbers."""
import hashlib
import json
from collections import defaultdict
from datetime import date

from django.db.models import Sum
from django.db.models.functions import TruncMonth
from django.db.utils import ConnectionDoesNotExist, DatabaseError
from django.utils import timezone
from rest_framework import serializers

from core.models.analytics import AnalyticsVerificationScope, DiseaseSourceApproval
from core.analytics.source_validation import internal_validation_enabled, history_notice
from core.models.gis import DiseaseCase, PurokBoundary
from core.models.facilities import Facility
from core.models.accounts import StaffProfile, User
from core.analytics.stock_forecast import medicine_analysis, stock_policy
from core.analytics.disease_data import canonical_disease_id, recorded_cases

from core.analytics.forecast_math import default_history_start, monthly_forecast
from core.analytics.forecast_math import shift_month as shift_month  # Keep the existing public import.


def month_start(value):
    return value.replace(day=1)


def forecast_filters(params, user):
    today = timezone.localdate()
    end = today
    try:
        if params.get("end_date"):
            end = date.fromisoformat(params["end_date"])
        start = date.fromisoformat(params["start_date"]) if params.get("start_date") else default_history_start(end)
        horizon = int(params.get("horizon", 3))
        disease_id = int(params["disease_id"]) if params.get("disease_id") else None
        purok_fid = int(params["purok_fid"]) if params.get("purok_fid") else None
    except (ValueError, TypeError) as exc:
        raise serializers.ValidationError("Use ISO dates, numeric disease and purok IDs, and an integer forecast horizon.") from exc
    if end > today:
        raise serializers.ValidationError({"end_date": "History cutoff must be today or earlier. Use Forecast ahead to select future months."})
    if start > end:
        raise serializers.ValidationError({"start_date": "Training start date must be on or before the history cutoff."})
    if (end - start).days > 1862:
        raise serializers.ValidationError({"start_date": "Choose up to 60 months of past records, or use the default available history."})
    if not 1 <= horizon <= 3:
        raise serializers.ValidationError({"horizon": "Choose 1, 2 or 3 future months in Forecast ahead."})
    barangay = params.get("barangay", "").strip()
    if user.role == User.Role.BHC:
        try:
            profile = user.staff_profile
            barangay = profile.barangay_designation or profile.facility.name.replace(" Barangay Health Center", "").replace(" BHC", "").strip()
        except StaffProfile.DoesNotExist as exc:
            raise serializers.ValidationError("Your BHC account needs an assigned facility and barangay.") from exc
        if not barangay or profile.facility.facility_type != Facility.FacilityType.BHC:
            raise serializers.ValidationError("Your BHC account needs an assigned facility and barangay.")
    if purok_fid is not None:
        try:
            purok = PurokBoundary.objects.using("gis").filter(fid=purok_fid).values("barangay").first()
        except (ConnectionDoesNotExist, DatabaseError) as exc:
            raise serializers.ValidationError({"purok_fid": "The GIS purok list is unavailable right now."}) from exc
        if not purok:
            raise serializers.ValidationError({"purok_fid": "Choose a valid purok."})
        if barangay and purok["barangay"].casefold() != barangay.casefold():
            raise serializers.ValidationError({"purok_fid": "The selected purok is outside your assigned barangay."})
        if not barangay:
            barangay = purok["barangay"]
    try:
        facility_id = int(params["facility_id"]) if params.get("facility_id") else None
    except (ValueError, TypeError) as exc:
        raise serializers.ValidationError({"facility_id": "Choose a valid facility."}) from exc
    return {"start": start, "end": end, "horizon": horizon, "barangay": barangay, "purok_fid": purok_fid, "disease_id": canonical_disease_id(disease_id),
            "category": params.get("medicine_category", "").strip(), "facility_id": facility_id, "variant": params.get("variant", "")}


def build_disease_series(filters):
    start, end, horizon = filters["start"], filters["end"], filters["horizon"]
    grouped = defaultdict(dict)
    try:
        records = recorded_cases(DiseaseCase.objects.using("gis")).filter(case_date__range=(start, end))
        if filters["barangay"]:
            records = records.filter(purok__barangay__iexact=filters["barangay"])
        if filters["disease_id"]:
            records = records.filter(disease_id=filters["disease_id"])
        invalid = records.filter(total_cases__lt=0).count()
        totals = (
            records.filter(total_cases__gte=0).annotate(month=TruncMonth("case_date"))
            .values("month", "disease_id", "disease__disease_name", "purok__barangay")
            .annotate(cases=Sum("total_cases")).order_by()
        )
        for row in totals.iterator(chunk_size=10000):
            key = (row["disease_id"], row["disease__disease_name"], row["purok__barangay"])
            grouped[key][row["month"]] = row["cases"]
    except (ConnectionDoesNotExist, DatabaseError):
        return [], 0, "unavailable"
    approvals = {}
    approvals_by_series = defaultdict(list)
    scoped_approvals = DiseaseSourceApproval.objects.filter(
        disease_id__in={key[0] for key in grouped}, barangay__in={key[2] for key in grouped},
    )
    for approval in scoped_approvals:
        approvals[(approval.disease_id, approval.barangay, approval.fingerprint)] = approval
        approvals_by_series[(approval.disease_id, approval.barangay)].append(approval)
    diseases = []
    allow_internal = internal_validation_enabled()
    for (disease_id, name, barangay), observations in sorted(grouped.items()):
        series = monthly_forecast(observations, start, end, horizon)
        # Tie approval to the observed monthly series, independent of leading missing months and forecast horizon.
        recorded = [row for row in series["history"] if row["actual"] is not None]
        fingerprint = hashlib.sha256(json.dumps(recorded, sort_keys=True).encode()).hexdigest()
        approval = approvals.get((disease_id, barangay, fingerprint))
        if not approval and recorded:
            for candidate in approvals_by_series[(disease_id, barangay)]:
                approved_values = {row["month"]: row["actual"] for row in candidate.approved_observations}
                if all(row["month"] in approved_values and approved_values[row["month"]] == row["actual"] for row in recorded):
                    approval = candidate
                    break
        internal = bool(approval and approval.verification_scope == AnalyticsVerificationScope.INTERNAL)
        source_verified = bool(approval and not internal)
        eligible = source_verified or (internal and allow_internal)
        if series["status"] == "ready" and not eligible:
            series.update(status="unverified_source", reason="CHO source verification is required before forecasting this disease series.",
                          forecasts=[], trend=None)
        diseases.append({"disease_id": disease_id, "disease": name, "barangay": barangay, **series,
                         "source_fingerprint": fingerprint, "source_verified": source_verified,
                         "source_validation_verified": internal, "forecast_source_eligible": eligible,
                         "verification_scope": approval.verification_scope if approval else None,
                         "source_reference": approval.source_reference if approval else ""})
    return diseases, invalid, "available"


def build_forecast_analysis(params, user, *, medicine_only=False):
    filters = forecast_filters(params, user)
    if filters.get("purok_fid") is not None:
        raise serializers.ValidationError({"purok_fid": "Forecasts summarize barangay cases. Use Analytics or the Health Map for purok-level counts."})
    if params.get("test_dataset_id"):
        from core.views.analytics_imports import get_test_batch, test_analysis
        batch = get_test_batch(params["test_dataset_id"], user)
        return test_analysis(batch, filters)
    diseases, invalid, source_status = build_disease_series(filters)
    medicines = medicine_analysis(filters, user, diseases)
    visible_diseases = [] if medicine_only else diseases
    return {"generated_at": timezone.now(), "filters": filters,
        "disease_source": "GIS disease_cases.total_cases grouped by case_date, disease ID and barangay", "gis_status": source_status,
        "medicine_source": "Recorded patient dispensing for consumption, confirmed inventory lots and transfer records for current stock",
        "provenance": history_notice() or "Recorded observations only. CHO source verification is required before live disease forecasts.",
        "is_internal_validation": any(row.get("source_validation_verified") for row in diseases) or any(row.get("is_internal_validation") for row in medicines),
        "limitations": ["Missing months are unknown. Partial months are excluded. At least 12 consecutive complete recorded months are required for a trial; aim for 24–36 months.",
            "Stale records suppress forecasts. A month with no dispensing records is not treated as verified zero demand.",
            "Stock is a current snapshot. Historical cutoffs do not produce a current stock balance or restock recommendation.",
            "Unknown expiry is excluded from usable stock. Confirmed dispatch dates and the configured lead time estimate future arrivals. Overdue and unconfirmed transfers are excluded from projected stock.",
            "Disease adjustments require both verified source observations and an approved formulation-level usage factor. Demand estimates support supply planning."],
        "policy": stock_policy(), "invalid_disease_records_excluded": invalid if not medicine_only else None,
        "diseases": visible_diseases, "medicines": medicines,
        "summary": {"disease_series": len(visible_diseases), "disease_forecasts_ready": sum(item["status"] == "ready" for item in visible_diseases),
            "medicine_series": len(medicines), "medicine_forecasts_ready": sum(item["consumption_forecast"]["status"] == "ready" for item in medicines),
            "medicine_stock_gap_items": sum((item["suggested_restock"] or 0) > 0 for item in medicines),
            "facilities_requiring_stock_review": sorted({item["facility"] for item in medicines if (item["suggested_restock"] or 0) > 0})}}
