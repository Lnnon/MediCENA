import calendar
import logging

from django.conf import settings
from django.db import transaction
from django.db.models import Prefetch, Q, Sum
from django.db.models.functions import TruncMonth
from django.db.utils import ConnectionDoesNotExist, DatabaseError
from django.utils import timezone

from core.models.analytics import (
    AnalyticsImportBatch,
    DiseaseMedicineAssociation,
    DiseaseSurveillanceSignal,
    StockAlert,
    StockRecommendationReview,
    SurveillanceDecision,
)
from core.analytics.forecast_service import (
    build_disease_series,
    default_history_start,
    month_start,
    shift_month,
)
from core.models.gis import DiseaseCase
from core.models.facilities import Facility
from core.models.accounts import StaffProfile, User
from core.models.notifications import SystemNotification
from core.analytics.disease_data import recorded_cases
from core.analytics.descriptive_analytics import summarize_case_reports
from core.services.notifications import notify_users
from core.analytics.stock_forecast import LOW_RISKS, available_facilities, medicine_analysis, planning_horizon


logger = logging.getLogger(__name__)


def last_complete_month(day):
    return day.replace(day=1) if day.day == calendar.monthrange(day.year, day.month)[1] else shift_month(day, -1)


def reported_overview(filters, *, include_puroks=True):
    start, end = filters["start"], filters["end"]
    available = True
    rows = []
    try:
        records = recorded_cases(DiseaseCase.objects.using("gis")).filter(case_date__range=(start, end), total_cases__gte=0)
        if filters["barangay"]:
            records = records.filter(purok__barangay__iexact=filters["barangay"])
        if filters.get("purok_fid"):
            records = records.filter(purok_id=filters["purok_fid"])
        if filters["disease_id"]:
            records = records.filter(disease_id=filters["disease_id"])
        columns = ["month", "disease_id", "disease__disease_name", "purok__barangay"]
        if include_puroks:
            columns.extend(("purok_id", "purok__purok_name"))
        grouped = records.annotate(month=TruncMonth("case_date")).values(*columns).annotate(cases=Sum("total_cases")).order_by()
        rows = [(
            item["month"], item["disease_id"], item["disease__disease_name"], item["purok__barangay"],
            *([item["purok_id"], item["purok__purok_name"]] if include_puroks else []), item["cases"],
        ) for item in grouped.iterator()]
    except (ConnectionDoesNotExist, DatabaseError):
        available = False
    return summarize_case_reports(rows, start, end, available)


def screening_evidence(series, period):
    baseline_months = 6
    history = {row["month"]: row["actual"] for row in series["history"]}
    latest = history.get(period.isoformat())
    before = [shift_month(period, -offset) for offset in range(baseline_months, 0, -1)]
    baseline_values = [history.get(month.isoformat()) for month in before]
    if latest is None or any(value is None for value in baseline_values):
        return None
    baseline = sum(baseline_values) / baseline_months
    change = latest - baseline
    percent = change / baseline * 100 if baseline else None
    unusual = change >= settings.SURVEILLANCE_MIN_CASE_INCREASE and (
        percent is None or percent >= settings.SURVEILLANCE_MIN_PERCENT_INCREASE
    )
    return {
        "cases": latest, "baseline": round(baseline, 2), "change": round(change, 2),
        "change_percent": round(percent, 2) if percent is not None else None, "unusual": unusual,
        "observations": [{"month": month.isoformat(), "cases": history[month.isoformat()]} for month in [*before, period]],
        "source": "PostGIS recorded monthly case totals",
        "source_verified": series["source_verified"],
        "internal_validation": series.get("source_validation_verified", False),
        "method": "Latest complete month compared with the mean of the preceding six recorded months.",
        "screening_threshold": {"minimum_cases": settings.SURVEILLANCE_MIN_CASE_INCREASE, "minimum_percent": settings.SURVEILLANCE_MIN_PERCENT_INCREASE},
    }


def signal_payload(signal, audit=False):
    data = {"id": signal.pk, "disease_id": signal.disease_id, "disease": signal.disease_name, "barangay": signal.barangay,
            "period": signal.period, "evidence": signal.evidence, "status": signal.status,
            "status_label": signal.get_status_display(), "detected_at": signal.detected_at,
            "signal_type": "Observed case increase"}
    if audit:
        data["decisions"] = [{
            "decision": item.decision, "notes": item.notes, "at": item.decided_at,
            "reviewer": (item.reviewer.get_full_name() or item.reviewer.username) if item.reviewer else None,
        } for item in signal.decisions.all()]
    return data


def signals_in_scope(filters, *, published_only=False, audit=False):
    signals = DiseaseSurveillanceSignal.objects.filter(period__range=(month_start(filters["start"]), month_start(filters["end"]))).exclude(disease_name__icontains="[DEMO]")
    if filters["barangay"]:
        signals = signals.filter(barangay__iexact=filters["barangay"])
    if filters["disease_id"]:
        signals = signals.filter(disease_id=filters["disease_id"])
    if published_only:
        signals = signals.filter(status=DiseaseSurveillanceSignal.Status.VERIFIED, decisions__decision="notified").distinct()
    if audit:
        signals = signals.prefetch_related(Prefetch("decisions", queryset=SurveillanceDecision.objects.select_related("reviewer").order_by("decided_at", "pk")))
    return [signal_payload(signal, audit=audit) for signal in signals.order_by("-period", "barangay", "disease_name")]


def bhc_users(barangay=None, facility_id=None):
    profiles = StaffProfile.objects.filter(user__is_active=True, user__role=User.Role.BHC, facility__facility_type=Facility.FacilityType.BHC)
    if facility_id is not None:
        return User.objects.filter(staff_profile__in=profiles.filter(facility_id=facility_id))
    ids = [
        profile.user_id for profile in profiles.select_related("facility")
        if (profile.barangay_designation.strip() or profile.facility.name.removesuffix(" Barangay Health Center").removesuffix(" BHC").strip()).casefold() == barangay.casefold()
    ]
    return User.objects.filter(pk__in=ids)


def refresh_stock_after_commit(facility_id):
    def refresh():
        try:
            refresh_surveillance(include_disease=False, facility_id=facility_id)
        except DatabaseError:
            logger.exception("Unable to refresh stock alerts for facility %s", facility_id)

    transaction.on_commit(refresh, robust=True)


def current_stock_plan(facility_id, variant):
    today = timezone.localdate()
    filters = {"start": default_history_start(today), "end": today, "horizon": planning_horizon(), "barangay": "",
               "disease_id": None, "category": "", "facility_id": facility_id, "variant": variant}
    series = planning_disease_series(filters, facility_id, variant=variant)
    return next(iter(medicine_analysis(filters, None, series)), None)


def planning_disease_series(filters, facility_id, variant=None):
    approved = DiseaseMedicineAssociation.objects.filter(status=DiseaseMedicineAssociation.Status.APPROVED)
    if variant:
        approved = approved.filter(variant_key=variant)
    if not approved.exists() and not AnalyticsImportBatch.objects.filter(is_test=False, status="applied").exists():
        return []
    if facility_id:
        facility = available_facilities(None, facility_id).get(facility_id)
        if not facility or not facility[1]:
            return []
        filters = {**filters, "barangay": facility[1]}
    return build_disease_series(filters)[0]


def refresh_surveillance(*, include_disease=True, include_stock=True, actor=None, facility_id=None):
    today = timezone.localdate()
    period = last_complete_month(today)
    start = default_history_start(today)
    filters = {"start": start, "end": today, "horizon": planning_horizon(), "barangay": "", "disease_id": None, "category": ""}
    filters["facility_id"] = facility_id
    series, gis_status = [], "not_checked"
    if include_disease:
        series, _, gis_status = build_disease_series(filters)
    elif include_stock:
        series = planning_disease_series(filters, facility_id)
    counts = {"new_disease_signals": 0, "new_stock_alerts": 0, "new_reviews": 0, "gis_status": gis_status}
    if include_disease:
        for item in series:
            evidence = screening_evidence(item, period)
            if evidence and evidence["unusual"]:
                with transaction.atomic():
                    signal, created = DiseaseSurveillanceSignal.objects.get_or_create(
                        disease_id=item["disease_id"], barangay=item["barangay"], period=period,
                        defaults={"disease_name": item["disease"], "evidence": evidence},
                    )
                    counts["new_disease_signals"] += created
                    if signal.status in {DiseaseSurveillanceSignal.Status.UNUSUAL, DiseaseSurveillanceSignal.Status.REVIEW}:
                        notify_users(
                            User.objects.filter(role=User.Role.CHO, is_active=True), actor=actor,
                            notification_type=SystemNotification.NotificationType.SYSTEM,
                            title="Unusual Disease Trend Detected",
                            message=f"An unusual increase in reported {signal.disease_name} cases was detected in {signal.barangay}. CHO verification is required before notifying the affected BHC.",
                            target_page="analytics", object_type="surveillance_signal", object_id=signal.pk,
                            deduplication_key=f"surveillance_detected:{signal.pk}",
                        )
    if include_stock:
        with transaction.atomic():
            facilities = Facility.objects.filter(facility_type=Facility.FacilityType.BHC).order_by("pk")
            if facility_id is not None:
                facilities = facilities.filter(pk=facility_id)
            # Serialize the scan before reading balances, including new alert episodes.
            list(facilities.select_for_update().values_list("pk", flat=True))
            rows = [row for row in medicine_analysis(filters, None, series) if row["facility_type"] == Facility.FacilityType.BHC]
            for row in rows:
                key = {"facility_id": row["facility_id"], "variant_key": row["variant_key"]}
                active = StockAlert.objects.select_for_update().filter(**key, resolved_at__isnull=True)
                if row["stock_risk"] not in LOW_RISKS and not row["suggested_restock"]:
                    if row["stock_risk"] == "adequate":
                        active.update(resolved_at=timezone.now())
                    continue
                alert, created = active.get_or_create(defaults={**key, "snapshot": alert_snapshot(row)})
                snapshot = alert_snapshot(row)
                if alert.snapshot != snapshot:
                    alert.snapshot = snapshot
                    alert.save(update_fields=["snapshot"])
                if created:
                    counts["new_stock_alerts"] += 1
                if row["stock_risk"] in LOW_RISKS:
                    recipients = list(bhc_users(facility_id=row["facility_id"]))
                    recipients.extend(User.objects.filter(is_active=True, role=User.Role.PHARMACIST, staff_profile__facility__facility_type=Facility.FacilityType.CHO))
                    supply_days = f"{row['days_of_supply']} estimated days of supply" if row["days_of_supply"] is not None else "insufficient usage data for days of supply"
                    notify_users(recipients, actor=actor, notification_type=SystemNotification.NotificationType.MEDICINE,
                                 title=f"Low Medicine Stock — {row['facility']}"[:160],
                                 message=f"{row['medicine']} {row['dosage']} {row['medicine_type']}: {row['available_stock']} usable units available; {supply_days}. Review supply at {row['facility']}.",
                                 target_page="stockAnalytics", object_type="stock_alert", object_id=alert.pk,
                                 deduplication_key=f"stock_shortage:{alert.pk}")
                if row["disease_demand_risk"]:
                    notify_users(
                        User.objects.filter(is_active=True).filter(
                            Q(role=User.Role.CHO) | Q(role=User.Role.PHARMACIST, staff_profile__facility__facility_type=Facility.FacilityType.CHO)
                        ), actor=actor, notification_type=SystemNotification.NotificationType.MEDICINE,
                        title="Potential Increase in Medicine Demand",
                        message=f"Verified disease trends may increase {row['medicine']} {row['dosage']} {row['medicine_type']} demand at {row['facility']}. Review projected supply and the pharmacist recommendation.",
                        target_page="stockAnalytics", object_type="medicine_demand_alert", object_id=alert.pk,
                        deduplication_key=f"medicine_demand:{alert.pk}",
                    )
                if row["suggested_restock"]:
                    review = alert.recommendations.order_by("-pk").first()
                    if review and review.status == StockRecommendationReview.Status.PENDING:
                        review.quantity = row["suggested_restock"]
                        review.evidence = snapshot
                        review.save(update_fields=["quantity", "evidence"])
                    elif review is None or review.quantity != row["suggested_restock"]:
                        StockRecommendationReview.objects.create(alert=alert, quantity=row["suggested_restock"], evidence=snapshot)
                        counts["new_reviews"] += 1
    return counts


def alert_snapshot(row):
    return {key: row[key] for key in ("medicine", "dosage", "medicine_type", "available_stock", "stock_risk",
            "days_of_supply", "reorder_point", "forecast_target_demand", "suggested_restock", "stock_as_of",
            "baseline_demand", "additional_demand", "disease_demand_risk", "shortage_date", "related_diseases")}
