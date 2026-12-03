import calendar
import math
from collections import defaultdict
from datetime import date, datetime, time, timedelta

from django.conf import settings
from django.db.models import Prefetch, Q
from django.utils import timezone

from core.models.analytics import (
    AnalyticsImportBatch,
    AnalyticsPlanningPolicy,
    DiseaseMedicineAssociation,
    StockAlert,
    StockRecommendationReview,
)
from core.models.facilities import Facility
from core.models.medicines import (
    Medicine,
    MedicineInventory,
    MedicineRequest,
    PatientMedicineDistribution,
    PatientMedicineRequest,
)
from core.models.accounts import User
from core.services.stock_ledger import lot_snapshot, stock_variant
from core.analytics.source_validation import usage_batches
from core.models.analytics import AnalyticsVerificationScope


LOW_RISKS = {"low", "critical", "out_of_stock"}
RISK_LABELS = {
    "low": "Low Stock",
    "critical": "Critical Stock",
    "out_of_stock": "Out of Stock",
    "adequate": "Adequate",
    "insufficient_data": "Insufficient Data",
}


def stock_policy():
    saved = AnalyticsPlanningPolicy.objects.order_by("-pk").first()
    return {**settings.MEDICINE_PLANNING_POLICY, **(saved.values if saved else {})}


def planning_horizon():
    # Include the partial current month when sizing the stock coverage projection.
    return max(3, math.ceil(stock_policy()["target_coverage_days"] / 28) + 1)


def facility_barangay(facility):
    return next(
        (profile.barangay_designation.strip() for profile in facility.staff.all() if profile.barangay_designation.strip()),
        facility.name.removesuffix(" Barangay Health Center").removesuffix(" BHC").strip(),
    ) if facility.facility_type == Facility.FacilityType.BHC else ""


def available_facilities(user, facility_id=None, barangay=""):
    queryset = Facility.objects.prefetch_related("staff").order_by("name", "pk")
    if user and user.role == User.Role.BHC:
        queryset = queryset.filter(pk=user.staff_profile.facility_id)
    if facility_id:
        queryset = queryset.filter(pk=facility_id)
    return {
        facility.pk: (facility, facility_barangay(facility))
        for facility in queryset
        if not barangay or facility_barangay(facility).casefold() == barangay.casefold()
    }


def day_start(day):
    return timezone.make_aware(datetime.combine(day, time.min))


def lot_available(medicine, as_of):
    return bool(medicine.expiry_date and medicine.expiry_date >= as_of
                and (medicine.issued_date is None or medicine.issued_date <= as_of))


def demand_schedule(forecast, uplift, today, days):
    totals = {point["month"]: point["predicted"] + uplift.get(point["month"], 0) for point in forecast["forecasts"]}
    result = []
    for offset in range(1, days + 1):
        day = today + timedelta(days=offset)
        month = day.replace(day=1).isoformat()
        if month not in totals:
            break
        result.append((day, totals[month] / calendar.monthrange(day.year, day.month)[1]))
    return result


def projected_supply(lots, incoming, reservations, schedule):
    """Account for known arrivals and remove only quantities that expire unused."""
    available = [[expiry, float(quantity)] for expiry, quantity in sorted(lots)]
    reserved = reservations
    for lot in available:
        held = min(lot[1], reserved)
        lot[1] -= held
        reserved -= held

    received = expired = unmet = 0
    shortage_date = None
    arrivals_by_day = defaultdict(list)
    for arrival, expiry, quantity in incoming:
        arrivals_by_day[arrival].append([expiry, float(quantity)])
    for day, demand in schedule:
        arrivals = arrivals_by_day[day]
        received += sum(lot[1] for lot in arrivals)
        available.extend(arrivals)
        available.sort()
        for lot in available:
            if lot[0] < day:
                expired += lot[1]
                lot[1] = 0
            used = min(lot[1], demand)
            lot[1] -= used
            demand -= used
        if demand > 0.000001 and shortage_date is None:
            shortage_date = day
        unmet += demand
    return {"confirmed_incoming": received, "expiring_unused_stock": expired,
            "projected_balance": sum(lot[1] for lot in available) - unmet - reserved,
            "shortage_date": shortage_date.isoformat() if shortage_date else None}


def calculate_stock(item, forecast, uplift, today, cutoff, daily_usage, policy, observed_daily_rate=None):
    from core.analytics.forecast_service import shift_month

    available = sum(quantity for _, quantity in item["current_lots"])
    reservations = item["reservations"]
    free = max(0, available - reservations)
    usage = observed_daily_rate if observed_daily_rate is not None else sum(daily_usage.values()) / policy["observation_days"] if daily_usage else None
    days_of_supply = free / usage if usage else None
    reorder_point = math.ceil(usage * policy["lead_time_days"] + policy["safety_stock_units"]) if usage else None
    raw_stock = sum(lot["quantity"] for lot in item["lots"])
    risk = "insufficient_data"
    if cutoff != today:
        days_of_supply = reorder_point = None
    elif not available and (item["lots"] or daily_usage):
        risk = "insufficient_data" if raw_stock and item["unknown_stock"] == raw_stock else "out_of_stock"
    elif usage:
        if free == 0 or days_of_supply <= policy["critical_days"]:
            risk = "critical"
        elif days_of_supply <= policy["low_days"] or free <= reorder_point:
            risk = "low"
        else:
            risk = "adequate"

    base = round(sum(point["predicted"] for point in forecast["forecasts"]), 4) if forecast["status"] == "ready" and forecast["forecasts"] else None
    additional = round(sum(uplift.values()), 4) if base is not None else None
    target = projected = suggested = net = shortage_date = baseline_shortage_date = None
    disease_risk = False
    if cutoff == today and base is not None:
        end_of_forecast = shift_month(date.fromisoformat(forecast["forecasts"][-1]["month"]), 1)
        schedule = demand_schedule(forecast, uplift, today, max(0, (end_of_forecast - today).days - 1))
        if schedule:
            projected = projected_supply(item["current_lots"], item["incoming"], reservations, schedule)
            shortage_date = projected["shortage_date"]
            baseline_schedule = demand_schedule(forecast, {}, today, len(schedule))
            baseline_projection = projected_supply(item["current_lots"], item["incoming"], reservations, baseline_schedule)
            baseline_shortage_date = baseline_projection["shortage_date"]
        target_schedule = schedule[:policy["target_coverage_days"]]
        if len(target_schedule) == policy["target_coverage_days"]:
            target = round(sum(amount for _, amount in target_schedule), 4)
            target_stock = projected_supply(item["current_lots"], item["incoming"], reservations, target_schedule)
            net = available - reservations + target_stock["confirmed_incoming"] - target_stock["expiring_unused_stock"]
            suggested = max(0, math.ceil(round(target + policy["safety_stock_units"] - net, 4)))
            disease_risk = bool(
                any(uplift.values()) and suggested and (
                    target_stock["projected_balance"] < policy["safety_stock_units"] or shortage_date
                )
            )

    return {
        "usable_stock": available, "available_stock": free, "unknown_expiry_stock": item["unknown_stock"],
        "expired_stock": item["expired_stock"], "reserved_stock": reservations,
        "pending_transfer_units": item["pending_transfer_units"],
        "confirmed_in_transit_units": item["overdue_transfers"] + sum(row[2] for row in item["incoming"]),
        "overdue_transfer_units": item["overdue_transfers"],
        "average_daily_usage": round(usage, 4) if usage else None, "usage_days_with_activity": len(daily_usage),
        "observation_days": policy["observation_days"],
        "days_of_supply": round(days_of_supply, 2) if days_of_supply is not None else None,
        "reorder_point": reorder_point, "stock_risk": risk, "stock_risk_label": RISK_LABELS[risk],
        "baseline_demand": base, "additional_demand": additional,
        "forecast_total_units": round(base + additional, 4) if base is not None else None,
        "expected_stock_balance": round(projected["projected_balance"], 2) if projected else None,
        "expiring_unused_stock": round(projected["expiring_unused_stock"], 2) if projected else None,
        "forecast_target_demand": target, "net_available_stock": round(net, 2) if net is not None else None,
        "suggested_restock": suggested,
        "shortage_date": shortage_date, "baseline_shortage_date": baseline_shortage_date,
        "disease_demand_risk": disease_risk,
        "shortage_status": "projected" if shortage_date else "none_projected" if projected else "unavailable",
    }


def medicine_analysis(filters, user, disease_series=()):
    from core.analytics.forecast_service import monthly_forecast, month_start, shift_month

    start, end, horizon = filters["start"], filters["end"], filters["horizon"]
    today = timezone.localdate()
    policy = stock_policy()
    facilities = available_facilities(user, filters.get("facility_id"), filters["barangay"])
    if not facilities:
        return []
    groups = {}

    def find(facility_id, medicine):
        variant = stock_variant(medicine)
        facility, barangay = facilities[facility_id]
        if filters.get("variant") and filters["variant"] != variant:
            return None
        if filters["category"] and filters["category"] != medicine.category:
            return None
        return groups.setdefault((facility_id, variant), {
            "facility_id": facility_id, "facility": facility.name, "facility_type": facility.facility_type,
            "barangay": barangay, "medicine_id": medicine.pk, "variant_key": variant,
            "medicine": medicine.name, "medicine_type": medicine.medicine_type,
            "dosage": medicine.dosage, "category": medicine.category, "unit": "inventory units",
            "lots": [], "current_lots": [], "incoming": [], "reservations": 0, "unknown_stock": 0,
            "expired_stock": 0, "pending_transfer_units": 0, "overdue_transfers": 0,
            "consumption": defaultdict(int), "daily_usage": defaultdict(int),
            "requests": defaultdict(int), "receipts": defaultdict(int),
            "imported_pairs": defaultdict(dict), "imported_months": set(), "import_sources": set(), "stockout_months": set(),
            "is_internal_validation": False,
        })

    use_start = end - timedelta(days=policy["observation_days"] - 1)
    consumption = PatientMedicineDistribution.objects.filter(
        facility_id__in=facilities, quantity__gt=0,
        distributed_at__gte=day_start(min(start, use_start)), distributed_at__lt=day_start(end + timedelta(days=1)),
    ).select_related("medicine").order_by()
    for row in consumption.iterator():
        item = find(row.facility_id, row.medicine)
        if item is None:
            continue
        day = timezone.localdate(row.distributed_at)
        if day >= start:
            item["consumption"][month_start(day)] += row.quantity
        if day >= use_start:
            item["daily_usage"][day] += row.quantity

    # Official complete monthly usage replaces, rather than adds to, in-app dispensing
    # for that same facility/formulation/month. Imported aggregates never create patient rows.
    from types import SimpleNamespace
    catalog = {stock_variant(medicine): medicine for medicine in Medicine.objects.all()}
    for batch in usage_batches().order_by("pk"):
        for row in batch.records:
            if not row["medicine"] or row["facility_id"] not in facilities:
                continue
            month = date.fromisoformat(row["month"])
            if not min(start, use_start.replace(day=1)) <= month <= end:
                continue
            variant = stock_variant(SimpleNamespace(name=row["medicine"], dosage=row["dosage"], medicine_type=row["form"]))
            medicine = catalog.get(variant)
            item = find(row["facility_id"], medicine) if medicine else None
            if item is None:
                continue
            item["consumption"][month] = row["units_dispensed"]
            item["imported_months"].add(month)
            item["import_sources"].add(batch.source_reference)
            item["is_internal_validation"] |= batch.verification_scope == AnalyticsVerificationScope.INTERNAL
            if row["stockout"]:
                item["stockout_months"].add(month)
            if row.get("paired_verified") and month >= start:
                item["imported_pairs"][row["disease_id"]][month] = (row["cases"], row["units_dispensed"])

    inventory = MedicineInventory.objects.filter(facility_id__in=facilities).select_related("medicine").order_by("pk")
    for lot in inventory.iterator():
        item = find(lot.facility_id, lot.medicine)
        if item is None:
            continue
        medicine = lot.medicine
        usable = lot_available(medicine, today)
        item["lots"].append({"id": lot.pk, **lot_snapshot(medicine), "quantity": lot.quantity, "usable": usable})
        if usable:
            item["current_lots"].append((medicine.expiry_date, lot.quantity))
        elif medicine.expiry_date is None:
            item["unknown_stock"] += lot.quantity
        elif medicine.expiry_date < today:
            item["expired_stock"] += lot.quantity

    statuses = MedicineRequest.Status
    active = Q(status__in=(statuses.REQUESTED, statuses.APPROVED, statuses.DISPATCHED))
    reserved_statuses = (PatientMedicineRequest.Status.AVAILABLE, PatientMedicineRequest.Status.READY_TO_GET)
    held_for_patient = Q(status=statuses.RELEASED, patient_request__status__in=reserved_statuses)
    start_at, end_at = day_start(start), day_start(end + timedelta(days=1))
    # Prescription-only referrals have no catalog lot yet. When CHO selects a
    # lot, it is dispensed directly to the patient and recorded in consumption,
    # not received into BHC inventory. Retain older BHC pickup transfers.
    supplies = MedicineRequest.objects.filter(
        active | held_for_patient | Q(created_at__gte=start_at, created_at__lt=end_at) | Q(received_at__gte=start_at, received_at__lt=end_at),
        source_facility_id__in=facilities, medicine__isnull=False, selected_medicine__isnull=True,
    ).exclude(status=statuses.DECLINED).select_related("medicine", "patient_request").order_by()
    for row in supplies.iterator():
        item = find(row.source_facility_id, row.medicine)
        if item is None:
            continue
        created = timezone.localdate(row.created_at)
        if start <= created <= end:
            item["requests"][month_start(created)] += row.quantity
        if row.received_at and start <= (received := timezone.localdate(row.received_at)) <= end:
            item["receipts"][month_start(received)] += row.quantity
        if row.status in (statuses.REQUESTED, statuses.APPROVED):
            item["pending_transfer_units"] += row.quantity
        elif row.status == statuses.DISPATCHED and row.dispatched_at:
            arrival = timezone.localdate(row.dispatched_at) + timedelta(days=policy["lead_time_days"])
            if lot_available(row.medicine, max(today, arrival)):
                if arrival <= today:
                    item["overdue_transfers"] += row.quantity
                else:
                    item["incoming"].append((arrival, row.medicine.expiry_date, row.quantity))
        elif row.status == statuses.RELEASED and row.patient_request_id and row.patient_request.status in reserved_statuses and lot_available(row.medicine, today):
            item["reservations"] += row.quantity

    associations = defaultdict(list)
    approved = DiseaseMedicineAssociation.objects.filter(status=DiseaseMedicineAssociation.Status.APPROVED).select_related("medicine")
    for association in approved:
        if association.variant_key == stock_variant(association.medicine):
            associations[association.variant_key].append(association)
    diseases = {(item["barangay"].casefold(), item["disease_id"]): item for item in disease_series}
    alerts = {
        (alert.facility_id, alert.variant_key): alert
        for alert in StockAlert.objects.filter(facility_id__in=facilities).order_by("pk").prefetch_related(
            Prefetch("recommendations", queryset=StockRecommendationReview.objects.prefetch_related("replenishment_requests").order_by("-pk")),
        )
    }
    result = []
    for key, item in groups.items():
        observed_usage = item.pop("consumption")
        forecast = monthly_forecast(observed_usage, start, end, horizon)
        if forecast["status"] == "insufficient_data":
            forecast["reason"] = "Insufficient historical medicine consumption data to generate a reliable forecast."
        requests = monthly_forecast(item.pop("requests"), start, end, horizon)
        receipts = item.pop("receipts")
        _, related = disease_uplift(item, associations[item["variant_key"]], diseases)
        for link in related:
            link.update(included=False, reason="A fitted case-to-usage model with verified comparable records is required; manual factors are not added to forecasts.")
        pairs = item.pop("imported_pairs")
        case_usage = None
        if len(pairs) == 1:
            disease_id, observations = next(iter(pairs.items()))
            disease = diseases.get((item["barangay"].casefold(), disease_id))
            if disease and disease["status"] == "ready" and disease.get("forecast_source_eligible", disease["source_verified"]):
                recorded = {row["month"]: row["actual"] for row in disease["history"]}
                if all(recorded.get(month.isoformat()) == values[0] for month, values in observations.items()):
                    from core.views.analytics_imports import paired_medicine_forecast
                    case_usage = paired_medicine_forecast({month: value[0] for month, value in observations.items()},
                        {month: value[1] for month, value in observations.items()}, disease, start, end, horizon)
        stockouts = item.pop("stockout_months")
        if any(start <= month <= end for month in stockouts):
            forecast.update(status="stockout_history", forecasts=[], reason="Verified stockout periods can understate demand; review supply coverage before forecasting.")
            if case_usage:
                case_usage.update(status="stockout_history", forecasts=[], reason=forecast["reason"])
        planning_forecast = {**forecast, "forecasts": case_usage["forecasts"]} if case_usage and case_usage["status"] == "ready" else forecast
        imported_months = item.pop("imported_months")
        daily_usage = item.pop("daily_usage")
        daily_rate = None
        if imported_months:
            recent = [shift_month(today, -offset) for offset in range(1, 4)]
            if all(month in observed_usage for month in recent):
                daily_rate = sum(observed_usage[month] for month in recent) / sum(calendar.monthrange(month.year, month.month)[1] for month in recent)
            daily_usage = {}
        stock = calculate_stock(item, planning_forecast, {}, today, end, daily_usage, policy, observed_daily_rate=daily_rate)
        baseline = sum(point["predicted"] for point in forecast["forecasts"]) if forecast["status"] == "ready" else None
        if case_usage and case_usage["status"] == "ready" and baseline is not None:
            stock.update(baseline_demand=round(baseline, 4), additional_demand=round(stock["forecast_total_units"] - baseline, 4))
        import_sources = sorted(item.pop("import_sources"))
        allocation_reason = forecast["reason"]
        if end != today:
            allocation_reason = "Use today's cutoff to compare current stock with future demand."
        elif forecast["status"] == "ready" and stock["suggested_restock"] is None:
            allocation_reason = "The selected forecast period does not cover the configured target stock coverage."
        elif stock["suggested_restock"] is not None:
            allocation_reason = f"Restock quantity uses {policy['target_coverage_days']} days of target coverage and {policy['safety_stock_units']} safety units."
        gap = max(0, math.ceil(stock["baseline_demand"] - stock["available_stock"])) if stock["baseline_demand"] is not None and today == end else None
        alert = alerts.get(key)
        reviews = list(alert.recommendations.all()) if alert else []
        review = reviews[0] if reviews else None
        visible = {key: value for key, value in item.items() if key not in {"current_lots", "incoming", "reservations", "unknown_stock", "expired_stock", "pending_transfer_units", "overdue_transfers"}}
        result.append({
            **visible, **stock,
            "stock_as_of": today.isoformat(), "historical_cutoff": end != today,
            "allocation_reason": allocation_reason,
            "consumption_forecast": forecast, "request_forecast": requests,
            "case_usage_forecast": case_usage, "import_sources": import_sources,
            "receipt_history": [{"month": month.isoformat(), "quantity": qty} for month, qty in sorted(receipts.items())],
            "stock_gap_units": gap,
            "related_diseases": related,
            "alert_id": alert.pk if alert and not alert.resolved_at else None,
            "alert_resolved": bool(alert and alert.resolved_at),
            "review_id": review.pk if review else None,
            "review_status": review.status if review else None,
            "review_label": review.get_status_display() if review else ("Needs pharmacist review" if stock["suggested_restock"] else "No saved review"),
            "review_quantity": review.quantity if review else None,
            "review_notes": review.review_notes if review and (not user or user.role != User.Role.BHC) else "",
            "reviewed_at": review.reviewed_at if review else None,
            "replenishment_requests": [
                {"id": request.pk, "status": request.status, "status_label": request.get_status_display(), "quantity": request.quantity}
                for saved_review in reviews for request in saved_review.replenishment_requests.all()
            ],
            "review_requests_submitted": bool(list(review.replenishment_requests.all())) if review else False,
        })
    return sorted(result, key=lambda row: (row["facility"], row["medicine"].casefold(), row["dosage"], row["variant_key"]))


def disease_uplift(item, associations, diseases):
    related = []
    candidates = defaultdict(list)
    for association in associations:
        series = diseases.get((item["barangay"].casefold(), association.disease_id))
        if series is None:
            continue
        used = bool(series["source_verified"] and series["status"] == "ready" and association.usage_factor)
        related.append({"disease": series["disease"], "disease_id": association.disease_id, "association": association.association_type,
                        "usage_factor": float(association.usage_factor) if association.usage_factor is not None else None,
                        "usage_assumptions": association.usage_assumptions,
                        "included": used, "reason": "Reviewed factor and verified forecast" if used else "Verified forecast and reviewed usage factor required"})
        if used:
            for prediction in series["forecasts"]:
                increase = max(0, prediction["predicted"] - series["history"][-1]["actual"])
                candidates[prediction["month"]].append(increase * float(association.usage_factor))
    # Use the largest incremental estimate to avoid stacking potentially overlapping populations.
    return {month: max(values) for month, values in candidates.items()}, related


def recommendation_payload(review):
    return {
        "id": review.pk, "facility": review.alert.facility.name, "medicine": review.evidence["medicine"],
        "status": review.status, "quantity": review.quantity, "notes": review.review_notes, "reviewed_at": review.reviewed_at,
    }
