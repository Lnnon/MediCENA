import calendar
from datetime import date

from django.db import transaction
from django.db.models import Count, Q
from django.db.models.functions import TruncMonth
from django.db.utils import ConnectionDoesNotExist, DatabaseError
from django.http import Http404
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response
from core.analytics.disease_data import recorded_diseases
from core.analytics.source_validation import first_complete_history_month, history_notice
from core.analytics.forecast_math import default_history_start

from core.models.analytics import (
    AnalyticsImportBatch,
    AnalyticsPlanningPolicy,
    DiseaseMedicineAssociation,
    DiseaseSourceApproval,
    DiseaseSurveillanceSignal,
    StockRecommendationReview,
    SurveillanceDecision,
)
from core.analytics.forecast_service import (
    build_disease_series,
    build_forecast_analysis,
    forecast_filters,
    month_start,
    shift_month,
)
from core.models.facilities import Facility
from core.models.medicines import Medicine
from core.models.medicines import MedicineRequest, PatientMedicineRequest
from core.models.gis import PurokBoundary
from core.models.patients import PatientProfile
from core.models.referrals import Referral
from core.models.notifications import SystemNotification
from core.models.accounts import User
from core.services.notifications import notify_users
from core.permissions import CHOOnly, HealthMonitoringAccess
from core.analytics.stock_forecast import (
    LOW_RISKS,
    available_facilities,
    medicine_analysis,
    planning_horizon,
    recommendation_payload,
    stock_policy,
)
from core.services.stock_ledger import stock_variant
from core.analytics.surveillance_service import (
    bhc_users,
    current_stock_plan,
    last_complete_month,
    refresh_surveillance,
    reported_overview,
    screening_evidence,
    signal_payload,
    signals_in_scope,
)


def require_planner(user):
    if user.role == User.Role.CHO:
        return
    profile = getattr(user, "staff_profile", None)
    if user.role == User.Role.PHARMACIST and profile and profile.facility.facility_type == Facility.FacilityType.CHO:
        return
    raise PermissionDenied("An authorized CHO or CHO pharmacist account is required.")


def activity_rollup(queryset, choices, start, end):
    status_counts = {row["status"]: row["total"] for row in queryset.order_by().values("status").annotate(total=Count("id"))}
    monthly_counts = {
        row["month"].date().isoformat(): row["total"]
        for row in queryset.annotate(month=TruncMonth("created_at")).values("month").annotate(total=Count("id"))
    }
    monthly = []
    cursor = month_start(start)
    final_month = month_start(end)
    while cursor <= final_month:
        monthly.append({"month": cursor.isoformat(), "count": monthly_counts.get(cursor.isoformat(), 0)})
        cursor = shift_month(cursor, 1)
    return {
        "total": queryset.count(),
        "by_status": [
            {"status": value, "label": label, "count": status_counts.get(value, 0)}
            for value, label in choices
        ],
        "monthly": monthly,
    }


def bhc_activity_overview(user, filters):
    profile = user.staff_profile
    facility_id = profile.facility_id
    barangay = filters["barangay"]
    date_range = (filters["start"], filters["end"])
    referrals = Referral.objects.filter(
        source_facility_id=facility_id,
        patient__barangay__iexact=barangay,
        created_at__date__range=date_range,
    )
    if filters.get("purok_fid"):
        referrals = referrals.filter(purok_fid=filters["purok_fid"])
    patient_requests = PatientMedicineRequest.objects.filter(
        bhc_facility_id=facility_id,
        patient__barangay__iexact=barangay,
        created_at__date__range=date_range,
    )
    supply_requests = MedicineRequest.objects.filter(
        source_facility_id=facility_id,
        patient_request__isnull=True,
        created_at__date__range=date_range,
    ).filter(Q(patient_id__isnull=True) | Q(patient__barangay__iexact=barangay))
    pharmacy_referrals = MedicineRequest.objects.filter(
        source_facility_id=facility_id,
        patient_request__isnull=False,
        created_at__date__range=date_range,
    ).filter(Q(patient_id__isnull=True) | Q(patient__barangay__iexact=barangay))
    return {
        "barangay": barangay,
        "facility": profile.facility.name,
        "referrals": activity_rollup(referrals, Referral.Status.choices, *date_range),
        "medicine_requests": activity_rollup(patient_requests, PatientMedicineRequest.Status.choices, *date_range),
        "supply_requests": activity_rollup(supply_requests, MedicineRequest.Status.choices, *date_range),
        "pharmacy_referrals": activity_rollup(pharmacy_referrals, MedicineRequest.Status.choices, *date_range),
    }


def overview(params, user):
    today = timezone.localdate()
    end = last_complete_month(today)
    try:
        end = date.fromisoformat(params["end_date"]) if params.get("end_date") else end.replace(day=calendar.monthrange(end.year, end.month)[1])
    except ValueError as exc:
        raise serializers.ValidationError({"end_date": "Select a valid reporting cutoff."}) from exc
    try:
        months = int(params.get("months", 12))
    except (TypeError, ValueError) as exc:
        raise serializers.ValidationError({"months": "Choose 6, 12 or 36 reporting months."}) from exc
    if months not in (6, 12, 36, 60):
        raise serializers.ValidationError({"months": "Choose 6, 12, 36 or 60 reporting months."})
    filters = forecast_filters({**params.dict(), "start_date": shift_month(end, 1 - months).isoformat(), "end_date": end.isoformat()}, user)
    descriptive = params.get("descriptive") == "1"
    if params.get("test_dataset_id"):
        from core.views.analytics_imports import get_test_batch, test_overview
        return Response(test_overview(get_test_batch(params["test_dataset_id"], user), filters, descriptive=descriptive))
    if params.get("section") == "signals":
        cho = user.role == User.Role.CHO
        return Response({"filters": filters, "is_test": False,
                         "signals": signals_in_scope(filters, published_only=not cho, audit=cho)})
    include_puroks = not (descriptive and user.role == User.Role.CHO and params.get("detail") == "barangay")
    reported = reported_overview(filters, include_puroks=include_puroks)
    if descriptive:
        try:
            barangays = list(PurokBoundary.objects.using("gis").order_by("barangay").values_list("barangay", flat=True).distinct()) if user.role == User.Role.CHO else [filters["barangay"]]
        except (ConnectionDoesNotExist, DatabaseError):
            barangays = []
        notice = history_notice()
        response = {**reported, "filters": filters, "barangays": barangays, "is_test": False,
                    "is_internal_validation": bool(notice),
                    "first_complete_history_month": first_complete_history_month(filters["barangay"], filters["disease_id"]),
                    "provenance": notice or "Stored GIS case reports. Counts are reported cases, not unique patients."}
        if user.role == User.Role.BHC:
            response["bhc_activity"] = bhc_activity_overview(user, filters)
        return Response(response)
    stock_filters = {**filters, "start": default_history_start(today), "end": today, "horizon": planning_horizon(), "disease_id": None}
    planning_series = []
    if DiseaseMedicineAssociation.objects.filter(status=DiseaseMedicineAssociation.Status.APPROVED).exists() or AnalyticsImportBatch.objects.filter(is_test=False, status="applied").exists():
        planning_series, _, _ = build_disease_series(stock_filters)
    stock = medicine_analysis(stock_filters, user, planning_series)
    stock = [row for row in stock if row["facility_type"] == Facility.FacilityType.BHC]
    cho = user.role == User.Role.CHO
    signals = signals_in_scope(filters, published_only=not cho, audit=cho)
    period = last_complete_month(end)
    series, _, _ = build_disease_series(filters) if cho else ([], 0, None)
    forecasting_series, _, _ = build_disease_series({
        **filters, "start": default_history_start(filters["end"]), "horizon": 3,
    })
    forecast_ready = bool(forecasting_series) and all(item["status"] == "ready" for item in forecasting_series)
    forecast_totals = {}
    if forecast_ready:
        for item in forecasting_series:
            for point in item["forecasts"]:
                forecast_totals[point["month"]] = forecast_totals.get(point["month"], 0) + point["predicted"]
    forecast_reason = next((item["reason"] for item in forecasting_series if item["status"] != "ready"), "No verified disease series in this scope.")
    keys = {(item["disease_id"], item["barangay"]) for item in signals if item["period"] == period}
    for item in series:
        evidence = screening_evidence(item, period)
        if evidence and not evidence["unusual"] and (item["disease_id"], item["barangay"]) not in keys:
            signals.append({"id": None, "disease_id": item["disease_id"], "disease": item["disease"], "barangay": item["barangay"],
                            "period": period, "status": "normal", "status_label": "Normal", "evidence": evidence, "signal_type": "Baseline monitoring"})
    try:
        barangays = list(PurokBoundary.objects.using("gis").order_by("barangay").values_list("barangay", flat=True).distinct()) if cho else [filters["barangay"]]
    except (ConnectionDoesNotExist, DatabaseError):
        barangays = []
    active_filters = {"start": month_start(filters["start"]), "end": filters["end"], "barangay": filters["barangay"], "disease_id": filters["disease_id"]}
    reviews = StockRecommendationReview.objects.filter(status=StockRecommendationReview.Status.PENDING, alert__resolved_at__isnull=True,
                                                        alert__facility_id__in=available_facilities(user, barangay=filters["barangay"]))
    return Response({
        **reported, "filters": active_filters, "signals": signals, "stock": stock, "barangays": barangays,
        "stock_horizon": stock_filters["horizon"],
        "disease_forecast": {
            "status": "ready" if forecast_ready else "unavailable",
            "reason": "Verified disease forecasts for the selected scope." if forecast_ready else forecast_reason,
            "forecasts": [{"month": month, "predicted": round(value, 4)} for month, value in sorted(forecast_totals.items())],
        },
        "summary": {
            "signals_for_review": sum(row["status"] in {"unusual", "under_review"} for row in signals),
            "bhcs_with_low_stock": len({row["facility_id"] for row in stock if row["stock_risk"] in LOW_RISKS}),
            "pending_pharmacist_reviews": reviews.count(),
        },
    })


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def medicine_forecast(request):
    require_planner(request.user)
    return Response(build_forecast_analysis(request.query_params, request.user, medicine_only=True))


@api_view(["POST"])
@permission_classes([IsAuthenticated])
def refresh_analytics(request):
    require_planner(request.user)
    return Response(refresh_surveillance(include_disease=request.user.role == User.Role.CHO, actor=request.user))


class ReviewInput(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["under_review", "verified", "dismissed", "notified"])
    notes = serializers.CharField(allow_blank=False, max_length=2000)
    advisory = serializers.CharField(required=False, allow_blank=True, max_length=2000)


@api_view(["GET"])
@permission_classes([CHOOnly])
def surveillance_recipients(request, pk):
    signal = get_object_or_404(DiseaseSurveillanceSignal, pk=pk)
    if signal.evidence.get("internal_validation"):
        raise serializers.ValidationError({"signal": "This history is verified for internal validation only; official health advisories require CHO source reports."})
    if signal.status != DiseaseSurveillanceSignal.Status.VERIFIED:
        raise serializers.ValidationError({"signal": "Verify the signal before preparing a health advisory."})
    return Response({
        "barangay": signal.barangay,
        "bhc": bhc_users(barangay=signal.barangay).count(),
        "patients": PatientProfile.objects.filter(
            user__is_active=True,
            user__role=User.Role.PATIENT,
            barangay__iexact=signal.barangay,
        ).count(),
    })


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def surveillance_advisory_detail(request, pk):
    signal = get_object_or_404(
        DiseaseSurveillanceSignal.objects.exclude(status=DiseaseSurveillanceSignal.Status.DISMISSED),
        pk=pk,
    )
    notification = SystemNotification.objects.filter(
        recipient=request.user,
        object_type="surveillance_signal",
        object_id=signal.pk,
    ).order_by("-created_at").first()
    if not notification:
        raise Http404("No published disease advisory was found for this account.")
    published = signal.decisions.filter(decision="notified").exists()
    is_cho = request.user.role == User.Role.CHO
    if is_cho:
        # CHO notifications are generated when a signal first needs review, before
        # an advisory is published to BHCs and patients.
        pass
    elif request.user.role not in {User.Role.BHC, User.Role.PATIENT} or not published:
        raise PermissionDenied("Disease advisories are available only to their CHO reviewer and intended recipients.")
    return Response({
        **signal_payload(signal),
        "advisory": notification.message if published else "",
        "advisory_title": notification.title,
        "sent_at": notification.created_at,
        "is_published": published,
    })


@api_view(["POST"])
@permission_classes([CHOOnly])
@transaction.atomic
def review_signal(request, pk):
    data = ReviewInput(data=request.data)
    data.is_valid(raise_exception=True)
    decision, notes = data.validated_data["decision"], data.validated_data["notes"]
    signal = get_object_or_404(DiseaseSurveillanceSignal.objects.select_for_update(), pk=pk)
    if decision == "notified":
        if signal.evidence.get("internal_validation"):
            raise serializers.ValidationError({"decision": "Generated history is verified for internal validation only and cannot be published as a CHO health advisory."})
        if signal.status != DiseaseSurveillanceSignal.Status.VERIFIED:
            raise serializers.ValidationError({"decision": "Verify the signal before notifying the affected BHC."})
        if signal.decisions.filter(decision="notified").exists():
            return Response(signal_payload(signal, audit=True))
        bhc_recipients = list(bhc_users(barangay=signal.barangay))
        patient_recipients = list(User.objects.filter(
            is_active=True,
            role=User.Role.PATIENT,
            patient_profile__barangay__iexact=signal.barangay,
        ))
        if not bhc_recipients and not patient_recipients:
            raise serializers.ValidationError({"decision": "No active BHC or patient recipients are registered in this barangay."})
        period = signal.period.strftime("%B %Y")
        advisory = data.validated_data.get("advisory", "").strip() or (
            f"CHO precautionary advisory for {signal.barangay}: Reported {signal.disease_name} cases were above the preceding six-month baseline for {period}. "
            "This is a surveillance advisory, not a confirmation of an outbreak. Follow official health guidance from your BHC."
        )
        title = f"CHO Health Advisory: {signal.disease_name}"[:160]
        common = {
            "actor": request.user,
            "notification_type": SystemNotification.NotificationType.SYSTEM,
            "title": title,
            "message": advisory,
            "object_type": "surveillance_signal",
            "object_id": signal.pk,
            "deduplication_key": f"surveillance_advisory:{signal.pk}",
        }
        notify_users(bhc_recipients, target_page="healthMap", **common)
        notify_users(patient_recipients, target_page="notifications", **common)
    else:
        allowed = {"unusual": {"under_review", "verified", "dismissed"}, "under_review": {"verified", "dismissed"}}
        if decision not in allowed.get(signal.status, set()):
            raise serializers.ValidationError({"decision": "The signal is already at a final decision or is already under review."})
        signal.status = decision
        signal.save(update_fields=["status"])
    SurveillanceDecision.objects.create(signal=signal, reviewer=request.user, decision=decision, notes=notes)
    response = signal_payload(signal, audit=True)
    if decision == "notified":
        response["recipient_counts"] = {"bhc": len(bhc_recipients), "patients": len(patient_recipients)}
    return Response(response)


class StockReviewInput(serializers.Serializer):
    decision = serializers.ChoiceField(choices=["verified", "dismissed"])
    notes = serializers.CharField(allow_blank=False, max_length=2000)
    quantity = serializers.IntegerField(min_value=1, required=False)


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def review_restock(request, pk):
    require_planner(request.user)
    if request.user.role != User.Role.PHARMACIST:
        raise PermissionDenied("An authorized CHO pharmacist must review replenishment quantities.")
    data = StockReviewInput(data=request.data)
    data.is_valid(raise_exception=True)
    decision = data.validated_data["decision"]
    facility_id = get_object_or_404(StockRecommendationReview.objects.select_related("alert"), pk=pk).alert.facility_id
    Facility.objects.select_for_update().get(pk=facility_id)
    review = get_object_or_404(StockRecommendationReview.objects.select_for_update().select_related("alert__facility"), pk=pk)
    if review.status != StockRecommendationReview.Status.PENDING or review.alert.resolved_at:
        raise serializers.ValidationError({"decision": "This recommendation is no longer pending for an active stock alert."})
    if decision == "verified":
        plan = current_stock_plan(review.alert.facility_id, review.alert.variant_key)
        if not plan or plan["suggested_restock"] != review.quantity or data.validated_data.get("quantity") != review.quantity:
            raise serializers.ValidationError({"quantity": "The current planning quantity has changed or is unavailable. Refresh stock alerts and review the current evidence."})
    review.status = decision
    review.reviewer = request.user
    review.review_notes = data.validated_data["notes"]
    review.reviewed_at = timezone.now()
    review.save(update_fields=["status", "reviewer", "review_notes", "reviewed_at"])
    if decision == "verified":
        notify_users(
            bhc_users(facility_id=review.alert.facility_id), actor=request.user,
            notification_type=SystemNotification.NotificationType.MEDICINE,
            title="Restocking recommendation verified",
            message=f"A pharmacist verified a {review.quantity}-unit supply recommendation for {review.evidence['medicine']}. Review and submit your BHC supply request.",
            target_page="stockAnalytics", object_type="restock_review", object_id=review.pk,
            deduplication_key=f"restock_verified:{review.pk}",
        )
    return Response(recommendation_payload(review))


class SourceInput(serializers.Serializer):
    disease_id = serializers.IntegerField(min_value=1)
    barangay = serializers.CharField(max_length=150)
    start_date = serializers.DateField()
    end_date = serializers.DateField()
    fingerprint = serializers.RegexField(r"^[0-9a-f]{64}$")
    source_reference = serializers.CharField(max_length=255)


@api_view(["POST"])
@permission_classes([CHOOnly])
def approve_source(request):
    data = SourceInput(data=request.data)
    data.is_valid(raise_exception=True)
    values = data.validated_data
    filters = forecast_filters({key: value.isoformat() if isinstance(value, date) else value for key, value in values.items()}, request.user)
    series, _, status = build_disease_series(filters)
    chosen = next((item for item in series if item["barangay"].casefold() == values["barangay"].casefold()), None)
    if status != "available" or not chosen or not chosen["observed_months"] or chosen["source_fingerprint"] != values["fingerprint"]:
        raise serializers.ValidationError({"detail": "The selected observations are unavailable or have changed. Reload the series before verifying."})
    approval, _ = DiseaseSourceApproval.objects.update_or_create(disease_id=chosen["disease_id"], barangay=chosen["barangay"], fingerprint=chosen["source_fingerprint"],
        defaults={"reviewer": request.user, "source_reference": values["source_reference"], "verification_scope": "cho_report", "reviewed_at": timezone.now(),
                  "approved_observations": [row for row in chosen["history"] if row["actual"] is not None]})
    return Response({"reviewed_at": approval.reviewed_at, "source_reference": approval.source_reference})


class AssociationInput(serializers.Serializer):
    disease_id = serializers.IntegerField(min_value=1)
    medicine_id = serializers.IntegerField(min_value=1)
    association_type = serializers.CharField(max_length=80)
    usage_factor = serializers.DecimalField(max_digits=8, decimal_places=4, required=False, allow_null=True, min_value=0)
    evidence_reference = serializers.CharField(max_length=255)
    usage_assumptions = serializers.CharField(max_length=2000, required=False, allow_blank=True)
    status = serializers.ChoiceField(choices=DiseaseMedicineAssociation.Status.choices)


def association_payload(item):
    return {"id": item.pk, "disease_id": item.disease_id, "medicine_id": item.medicine_id, "variant_key": item.variant_key,
            "association_type": item.association_type, "usage_factor": item.usage_factor, "evidence_reference": item.evidence_reference,
            "usage_assumptions": item.usage_assumptions,
            "status": item.status, "reviewed_at": item.reviewed_at, "reviewer": item.reviewer.get_username() if item.reviewer else None}


@api_view(["GET", "POST"])
@permission_classes([IsAuthenticated])
def associations(request):
    require_planner(request.user)
    if request.method == "GET":
        rows = DiseaseMedicineAssociation.objects.select_related("reviewer").order_by("disease_id", "medicine_id")
        return Response([association_payload(item) for item in rows])
    data = AssociationInput(data=request.data)
    data.is_valid(raise_exception=True)
    values = data.validated_data
    medicine = get_object_or_404(Medicine, pk=values["medicine_id"])
    if not medicine.dosage.strip() or not medicine.medicine_type.strip():
        raise serializers.ValidationError({"medicine_id": "Choose a verified strength and formulation."})
    from core.models.gis import Disease
    try:
        valid = recorded_diseases(Disease.objects.using("gis")).filter(pk=values["disease_id"]).exists()
    except (ConnectionDoesNotExist, DatabaseError) as exc:
        raise serializers.ValidationError({"disease_id": "The GIS disease catalog is unavailable."}) from exc
    if not valid:
        raise serializers.ValidationError({"disease_id": "Choose a disease from the GIS catalog."})
    item, _ = DiseaseMedicineAssociation.objects.update_or_create(
        disease_id=values["disease_id"], variant_key=stock_variant(medicine),
        defaults={**values, "usage_factor": values.get("usage_factor"), "reviewer": request.user},
    )
    return Response(association_payload(item))


class PlanningPolicyInput(serializers.Serializer):
    revision = serializers.IntegerField(min_value=0)
    observation_days = serializers.IntegerField(min_value=1, max_value=1096)
    lead_time_days = serializers.IntegerField(min_value=1, max_value=180)
    target_coverage_days = serializers.IntegerField(min_value=1, max_value=180)
    safety_stock_units = serializers.IntegerField(min_value=0, max_value=1000000)
    low_days = serializers.IntegerField(min_value=1, max_value=180)
    critical_days = serializers.IntegerField(min_value=1, max_value=180)
    reason = serializers.CharField(max_length=500)

    def validate(self, values):
        if values["critical_days"] > values["low_days"]:
            raise serializers.ValidationError({"critical_days": "Critical days must be at or below low-stock days."})
        return values


def planning_policy_payload():
    latest = AnalyticsPlanningPolicy.objects.select_related("reviewer").order_by("-pk").first()
    return {
        "values": stock_policy(), "revision": latest.pk if latest else 0,
        "allow_internal_validation_forecasts": bool(latest and latest.allow_internal_validation_forecasts),
        "reviewer": latest.reviewer.get_username() if latest and latest.reviewer else None,
        "reviewed_at": latest.created_at if latest else None, "reason": latest.reason if latest else "",
    }


@api_view(["GET", "PATCH"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def planning_policy(request):
    require_planner(request.user)
    if request.method == "PATCH":
        data = PlanningPolicyInput(data=request.data)
        data.is_valid(raise_exception=True)
        # Lock the planner accounts to serialize the first revision and later edits.
        list(User.objects.select_for_update().filter(role__in=[User.Role.CHO, User.Role.PHARMACIST]).order_by("pk").values_list("pk", flat=True))
        values = dict(data.validated_data)
        revision = values.pop("revision")
        latest = AnalyticsPlanningPolicy.objects.order_by("-pk").first()
        if revision != (latest.pk if latest else 0):
            raise serializers.ValidationError({"revision": "Planning settings changed. Reload the settings before saving."})
        AnalyticsPlanningPolicy.objects.create(values={key: value for key, value in values.items() if key != "reason"},
                                               reviewer=request.user, reason=values["reason"],
                                               allow_internal_validation_forecasts=bool(latest and latest.allow_internal_validation_forecasts))
    return Response(planning_policy_payload())


@api_view(["POST"])
@permission_classes([IsAuthenticated])
@transaction.atomic
def request_restock(request, pk):
    profile = getattr(request.user, "staff_profile", None)
    if request.user.role != User.Role.BHC or not profile or profile.facility.facility_type != Facility.FacilityType.BHC:
        raise PermissionDenied("The assigned BHC must submit its supply request.")
    Facility.objects.select_for_update().get(pk=profile.facility_id)
    review = get_object_or_404(StockRecommendationReview.objects.select_for_update().select_related("alert"), pk=pk, alert__facility=profile.facility)
    if review.status != StockRecommendationReview.Status.VERIFIED:
        raise serializers.ValidationError({"review": "Pharmacist verification is required before requesting recommended supplies."})
    existing = list(review.replenishment_requests.all().order_by("pk"))
    if not existing:
        latest = review.alert.recommendations.order_by("-pk").first()
        plan = current_stock_plan(profile.facility_id, review.alert.variant_key)
        if review.alert.resolved_at or latest.pk != review.pk or not plan or plan["suggested_restock"] != review.quantity:
            raise serializers.ValidationError({"review": "Refresh the alert and obtain a current pharmacist review before requesting stock."})
        from core.serializers.medicines import MedicineRequestSerializer
        remaining = review.quantity
        while remaining:
            quantity = min(1000, remaining)
            serializer = MedicineRequestSerializer(data={"medicine": plan["medicine_id"], "quantity": quantity}, context={"request": request})
            serializer.is_valid(raise_exception=True)
            existing.append(serializer.save())
            remaining -= quantity
        review.replenishment_requests.add(*existing)
    return Response({"requests": [{"id": item.pk, "status": item.status, "quantity": item.quantity} for item in existing]})


@api_view(["GET"])
@permission_classes([HealthMonitoringAccess])
def monitoring_layers(request):
    today = timezone.localdate()
    filters = forecast_filters(request.query_params, request.user)
    filters["start"] = shift_month(today, -11)
    cho = request.user.role == User.Role.CHO
    signals = signals_in_scope(filters, published_only=not cho)
    stock_filters = {**filters, "disease_id": None, "end": today, "horizon": 1}
    stock = medicine_analysis(stock_filters, request.user)
    return Response({"signals": signals, "stock": [
        {"barangay": row["barangay"], "facility": row["facility"], "medicine": row["medicine"], "dosage": row["dosage"], "form": row["medicine_type"],
         "risk": row["stock_risk"], "label": row["stock_risk_label"], "available": row["available_stock"]}
        for row in stock if row["facility_type"] == Facility.FacilityType.BHC and row["stock_risk"] in LOW_RISKS
    ]})
