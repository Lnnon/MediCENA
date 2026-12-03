"""Audited CSV imports and an isolated, explicitly synthetic forecast workspace."""
import calendar
import csv
import io
import hashlib
from collections import defaultdict
from datetime import date, timedelta

from django.conf import settings
from django.db import connections, transaction
from django.db.utils import ConnectionDoesNotExist, DatabaseError
from django.core.exceptions import ImproperlyConfigured
from django.http import Http404, HttpResponse
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers
from rest_framework.decorators import api_view, permission_classes
from rest_framework.exceptions import PermissionDenied
from rest_framework.permissions import IsAuthenticated
from rest_framework.response import Response

from core.models.analytics import AnalyticsImportBatch
from core.models.accounts import User
from core.models.notifications import SystemNotification
from core.analytics.forecast_math import forecast_error_metrics, least_squares, monthly_forecast, predict, shift_month
from core.models.gis import Disease, PurokBoundary
from core.models.medicines import Medicine
from core.analytics.descriptive_analytics import summarize_case_reports
from core.services.stock_ledger import stock_variant
from types import SimpleNamespace
from core.permissions import CHOOnly
from core.analytics.stock_forecast import calculate_stock, stock_policy

FIELDS = ["dataset_kind", "month", "disease_id", "disease", "barangay", "purok_fid", "cases",
          "medicine", "dosage", "form", "units_dispensed", "usable_stock", "stock_as_of", "stockout", "facility_id"]


def sample_csv():
    output = io.StringIO(newline="")
    writer = csv.DictWriter(output, fieldnames=FIELDS)
    writer.writeheader()
    today = timezone.localdate()
    last = shift_month(today, -1)
    for index in range(36):
        month = shift_month(last, index - 35)
        for area, purok, base, stock in [("Ibabang Iyam", 900001, 12, 20), ("Cotta", 900002, 7, 240)]:
            cases = base + index // 4 + {11: 22, 12: 18, 1: 15, 6: 8, 7: 12}.get(month.month, 0)
            cases += 25 if index >= 34 else 0  # Explicit test increase for the review queue.
            writer.writerow(dict(dataset_kind="test", month=month.strftime("%Y-%m"), disease_id=900001,
                                 disease="Dengue", barangay=area, purok_fid=purok, cases=cases,
                                 medicine="Sample Medicine A", dosage="500 mg", form="Tablet",
                                 units_dispensed=30 + 4 * cases + (index % 3 - 1) * 3,
                                 usable_stock=stock, stock_as_of=today.isoformat(), stockout=0, facility_id=purok))
            for identifier, name, count in [(900002, "Diarrhea", base // 2 + index // 9 + index % 3),
                                             (900003, "Influenza-like illness", base + index // 6 + (8 if month.month in (6, 7, 8) else 0))]:
                writer.writerow(dict(dataset_kind="test", month=month.strftime("%Y-%m"), disease_id=identifier,
                                     disease=name, barangay=area, purok_fid=purok, cases=count))
    return output.getvalue()


def get_test_batch(identifier, user):
    from django.shortcuts import get_object_or_404
    from rest_framework.exceptions import PermissionDenied
    if user.role != "cho":
        raise PermissionDenied("Only CHO can open the isolated test workspace.")
    try:
        identifier = int(identifier)
    except (TypeError, ValueError) as failure:
        raise serializers.ValidationError({"test_dataset_id": "Choose an imported test dataset."}) from failure
    return get_object_or_404(AnalyticsImportBatch, pk=identifier, is_test=True, status="ready")


def _test_signal_from_params(batch, params, user):
    from django.utils.dateparse import parse_date
    from rest_framework.exceptions import NotFound
    from core.analytics.forecast_service import forecast_filters
    from core.analytics.forecast_math import shift_month
    from core.analytics.surveillance_service import last_complete_month

    today = timezone.localdate()
    try:
        raw_end = params.get("end_date")
        end = raw_end if isinstance(raw_end, date) else parse_date(raw_end or "") if raw_end else None
        if raw_end and end is None:
            raise ValueError
        if end is None:
            previous = last_complete_month(today)
            end = previous.replace(day=calendar.monthrange(previous.year, previous.month)[1])
        months = int(params.get("months", 12))
        if months not in (6, 12, 36):
            raise ValueError
    except (TypeError, ValueError):
        raise serializers.ValidationError({"end_date": "Choose a valid reporting cutoff and 6, 12 or 36 reporting months."})

    filter_params = dict(params)
    filter_params["start_date"] = shift_month(end, 1 - months).isoformat()
    filter_params["end_date"] = end.isoformat()
    filters = forecast_filters(filter_params, user)
    report = test_overview(batch, filters)
    identifier = str(params.get("signal_id", ""))
    signal = next((item for item in report["signals"] if item["id"] == identifier), None)
    if not signal:
        raise NotFound("This test signal is no longer in the selected reporting scope.")
    return signal


def _test_signal_recipient_users(barangay):
    from core.analytics.surveillance_service import bhc_users

    bhc = list(bhc_users(barangay=barangay))
    patients = list(User.objects.filter(
        is_active=True,
        role=User.Role.PATIENT,
        patient_profile__barangay__iexact=barangay,
    ))
    return bhc, patients


def _test_signal_response(signal, state, recipient_counts=None):
    labels = {"unusual": "Test · needs review", "under_review": "Test · under review",
              "verified": "Test · verified", "dismissed": "Test · dismissed"}
    payload = {**signal, "status": state.get("status", signal["status"]),
               "status_label": labels.get(state.get("status", signal["status"]), "Test · needs review"),
               "decisions": state.get("decisions", [])}
    if recipient_counts is not None:
        payload["recipient_counts"] = recipient_counts
    return payload


class TestSignalDecisionInput(serializers.Serializer):
    signal_id = serializers.CharField(max_length=255)
    decision = serializers.ChoiceField(choices=["under_review", "verified", "dismissed", "notified"])
    notes = serializers.CharField(allow_blank=False, max_length=2000)
    end_date = serializers.DateField(required=False)
    months = serializers.ChoiceField(choices=[6, 12, 36], required=False, default=12)
    barangay = serializers.CharField(required=False, allow_blank=True)
    disease_id = serializers.IntegerField(required=False, allow_null=True)
    advisory = serializers.CharField(required=False, allow_blank=True, max_length=2000)


@api_view(["GET"])
@permission_classes([CHOOnly])
def test_signal_recipients(request, batch_id):
    if not settings.DEMO_TEST_NOTIFICATIONS_ENABLED:
        raise PermissionDenied("Demo notifications are disabled in this environment.")
    batch = get_test_batch(batch_id, request.user)
    signal = _test_signal_from_params(batch, request.query_params.dict(), request.user)
    state = (batch.review_state or {}).get(signal["id"], {})
    if state.get("status", signal["status"]) != "verified":
        raise serializers.ValidationError({"signal": "Verify the test signal before preparing a demo advisory."})
    bhc, patients = _test_signal_recipient_users(signal["barangay"])
    return Response({"barangay": signal["barangay"], "bhc": len(bhc), "patients": len(patients),
                     "delivery": "in_app_demo_only"})


@api_view(["GET"])
@permission_classes([IsAuthenticated])
def test_advisory_detail(request, batch_id):
    if not settings.DEMO_TEST_NOTIFICATIONS_ENABLED:
        raise PermissionDenied("Demo notifications are disabled in this environment.")
    if request.user.role not in {User.Role.BHC, User.Role.PATIENT}:
        raise PermissionDenied("Demo advisories are available only to BHC and patient recipients.")
    batch = get_object_or_404(AnalyticsImportBatch, pk=batch_id, is_test=True, status="ready")
    notification = SystemNotification.objects.filter(
        recipient=request.user,
        object_type="demo_surveillance_signal",
        object_id=batch.pk,
    ).order_by("-created_at").first()
    if not notification:
        raise Http404("No demo advisory was sent to this account.")

    published_state = next((state for state in (batch.review_state or {}).values()
                            if state.get("advisory") == notification.message
                            and any(item.get("decision") == "notified" for item in state.get("decisions", []))), {})
    alert = published_state.get("alert")
    if not alert:
        disease = notification.title.partition(":")[2].strip() or "Reported disease"
        profile = getattr(request.user, "patient_profile", None)
        staff = getattr(request.user, "staff_profile", None)
        facility = getattr(staff, "facility", None) if staff else None
        barangay = (getattr(profile, "barangay", "") or getattr(staff, "barangay_designation", "")
                    or (facility.name.removesuffix(" Barangay Health Center").removesuffix(" BHC") if facility else ""))
        alert = {"disease": disease, "barangay": barangay, "period": None, "evidence": {},
                 "status": "verified", "status_label": "Demo advisory", "is_test": True}
    return Response({**alert, "advisory": notification.message, "advisory_title": notification.title,
                     "sent_at": notification.created_at, "is_published": True, "is_test": True})


@api_view(["POST"])
@permission_classes([CHOOnly])
@transaction.atomic
def review_test_signal(request, batch_id):
    if not settings.DEMO_TEST_NOTIFICATIONS_ENABLED:
        raise PermissionDenied("Demo notifications are disabled in this environment.")
    values = TestSignalDecisionInput(data=request.data)
    values.is_valid(raise_exception=True)
    data = values.validated_data
    batch = get_test_batch(batch_id, request.user)
    batch = AnalyticsImportBatch.objects.select_for_update().get(pk=batch.pk)
    signal = _test_signal_from_params(batch, data, request.user)
    review_state = dict(batch.review_state or {})
    state = dict(review_state.get(signal["id"], {}))
    status = state.get("status", signal["status"])
    decisions = list(state.get("decisions", []))
    decision, notes = data["decision"], data["notes"]
    recipient_counts = None

    if decision == "notified":
        if status != "verified":
            raise serializers.ValidationError({"decision": "Verify the test signal before sending the demo advisory."})
        if any(item.get("decision") == "notified" for item in decisions):
            raise serializers.ValidationError({"decision": "A demo advisory was already sent for this signal."})
        advisory = data.get("advisory", "").strip()
        if not advisory:
            raise serializers.ValidationError({"advisory": "Enter the demo advisory message."})
        bhc, patients = _test_signal_recipient_users(signal["barangay"])
        if not bhc and not patients:
            raise serializers.ValidationError({"decision": "No active BHC staff or patient accounts are registered in this barangay."})
        signal_period = signal["period"]
        if isinstance(signal_period, str):
            signal_period = date.fromisoformat(signal_period)
        period = signal_period.strftime("%B %Y")
        title = f"DEMO CHO Health Advisory: {signal['disease']}"[:160]
        object_type = "demo_surveillance_signal"
        for users, target_page in ((bhc, "healthMap"), (patients, "notifications")):
            for recipient in users:
                event = f"demo-surveillance:{batch.pk}:{signal['id']}:{recipient.pk}"
                event_key = hashlib.sha256(event.encode()).hexdigest()
                SystemNotification.objects.get_or_create(event_key=event_key, defaults={
                    "recipient": recipient,
                    "actor": request.user,
                    "notification_type": SystemNotification.NotificationType.SYSTEM,
                    "title": title,
                    "message": advisory,
                    "target_page": target_page,
                    "object_type": object_type,
                    "object_id": batch.pk,
                })
        recipient_counts = {"bhc": len(bhc), "patients": len(patients), "sms_queued": False}
        status_after = status
    else:
        allowed = {"unusual": {"under_review", "verified", "dismissed"},
                   "under_review": {"verified", "dismissed"}}
        if decision not in allowed.get(status, set()):
            raise serializers.ValidationError({"decision": "The test signal is already at a final decision or is already under review."})
        status_after = decision

    record = {"decision": decision, "notes": notes, "at": timezone.now().isoformat(),
              "reviewer": request.user.get_full_name() or request.user.username}
    decisions.append(record)
    state.update({"status": status_after, "decisions": decisions})
    if decision == "notified":
        state["advisory"] = advisory
        state["alert"] = {
            "id": signal["id"],
            "disease_id": signal["disease_id"],
            "disease": signal["disease"],
            "barangay": signal["barangay"],
            "period": signal_period.isoformat(),
            "evidence": signal["evidence"],
            "status": "verified",
            "status_label": "Demo · verified",
            "is_test": True,
        }
    review_state[signal["id"]] = state
    batch.review_state = review_state
    batch.save(update_fields=["review_state"])
    return Response(_test_signal_response(signal, state, recipient_counts))


def test_overview(batch, filters, descriptive=False):
    from core.analytics.forecast_math import default_history_start
    from core.analytics.stock_forecast import LOW_RISKS, planning_horizon
    from core.analytics.surveillance_service import last_complete_month, screening_evidence

    today = timezone.localdate()
    start, end = filters["start"], filters["end"]
    rows, seen = [], set()
    for row in batch.records:
        key = (row["month"], row["disease_id"], row["purok_fid"])
        month = date.fromisoformat(row["month"])
        if (key in seen or not start <= month <= end or (filters["barangay"] and row["barangay"] != filters["barangay"])
                or (filters["disease_id"] and row["disease_id"] != filters["disease_id"])):
            continue
        seen.add(key)
        rows.append((month, row["disease_id"], row["disease"], row["barangay"], row["cases"]))
    report = {
        **summarize_case_reports(rows, start, end),
        "filters": {**filters, "test_dataset_id": batch.pk},
        "disease_options": list({row["disease_id"]: {"id": row["disease_id"], "disease_name": row["disease"]} for row in batch.records}.values()),
        "barangays": sorted({row["barangay"] for row in batch.records}), "gis_status": "test",
        "is_test": True, "dataset": batch_label(batch),
        "provenance": "Synthetic case reports are isolated from live GIS and stock. CHO demo review state is saved with this import batch; demo advisory notifications are in-app only and do not queue SMS.",
    }
    report["monthly_history"] = [{**row, "month": row["month"].isoformat()} for row in report["monthly_history"]]
    if descriptive:
        return report
    # Use complete history for screening, and a current snapshot for stock planning,
    # exactly as the live overview does; neither path persists operational objects.
    history = test_analysis(batch, {**filters, "start": default_history_start(end)})
    planning = test_analysis(batch, {**filters, "start": default_history_start(today), "end": today,
                                     "horizon": planning_horizon(), "disease_id": None})
    signals = []
    period = last_complete_month(end)
    for item in history["diseases"]:
        evidence = screening_evidence(item, period)
        if evidence and evidence["unusual"]:
            evidence["source"] = "Isolated imported test observations"
            signal_id = f'test-{batch.pk}-{item["disease_id"]}-{item["barangay"]}'
            saved = (batch.review_state or {}).get(signal_id, {})
            status = saved.get("status", "unusual")
            labels = {"unusual": "Test · needs review", "under_review": "Test · under review",
                      "verified": "Test · verified", "dismissed": "Test · dismissed"}
            signals.append({"id": f'test-{batch.pk}-{item["disease_id"]}-{item["barangay"]}', "disease_id": item["disease_id"],
                            "disease": item["disease"], "barangay": item["barangay"], "period": period,
                            "evidence": evidence, "status": status, "status_label": labels.get(status, "Test · needs review"),
                            "signal_type": "Test observed increase", "decisions": saved.get("decisions", []), "is_test": True})
    stock = planning["medicines"]
    return {**report,
            "stock": stock, "stock_horizon": planning_horizon(), "signals": signals, "is_test": True, "dataset": batch_label(batch),
            "provenance": "Synthetic case reports are isolated from live GIS and stock. CHO demo review state is saved with this import batch; demo advisory notifications are in-app only and do not queue SMS.",
            "summary": {"signals_for_review": len(signals), "bhcs_with_low_stock": len({row["facility_id"] for row in stock if row["stock_risk"] in LOW_RISKS}),
                        "pending_pharmacist_reviews": 0}}


def parse_csv(upload, is_test):
    if not upload or upload.size > 2_000_000:
        raise serializers.ValidationError({"file": "Choose a UTF-8 CSV file up to 2 MB."})
    try:
        reader = csv.DictReader(io.StringIO(upload.read().decode("utf-8-sig")))
        if not set(FIELDS[:7]).issubset(reader.fieldnames or []):
            raise ValueError("Missing columns. Download the CSV template first.")
        records, case_keys, medicine_keys = [], {}, set()
        latest = shift_month(timezone.localdate(), -1)
        for number, raw in enumerate(reader, 2):
            if number > 5001:
                raise ValueError("A file can contain at most 5,000 records.")
            row = {key: (raw.get(key) or "").strip() for key in FIELDS}
            try:
                month = date.fromisoformat(row["month"] + "-01")
                if month > latest:
                    raise ValueError("Use complete past reporting months.")
                if row["dataset_kind"] != ("test" if is_test else "verified"):
                    raise ValueError("Test CSV files can only be imported into test mode.")
                for key in ("disease_id", "purok_fid", "cases"):
                    row[key] = int(row[key])
                    if not (0 if key == "cases" else 1) <= row[key] <= 2_147_483_647:
                        raise ValueError(f"{key} must be a valid nonnegative count or positive ID.")
                if not row["disease"] or not row["barangay"] or max(len(row["disease"]), len(row["barangay"])) > 150:
                    raise ValueError("Disease and barangay names are required (up to 150 characters).")
                if "[demo]" in row["disease"].lower():
                    raise ValueError("Use a condition name without the retired [DEMO] label.")
                row["month"] = month.isoformat()
                key = (month, row["disease_id"], row["purok_fid"])
                if key in case_keys and case_keys[key] != row["cases"]:
                    raise ValueError("Conflicting case totals for the same month, disease and purok.")
                case_keys[key] = row["cases"]
                if row["medicine"]:
                    if not row["dosage"] or not row["form"]:
                        raise ValueError("Medicine strength and form are required.")
                    for field in ("units_dispensed", "usable_stock"):
                        row[field] = int(row[field]) if row[field] else (None if field == "usable_stock" else -1)
                        if row[field] is not None and not 0 <= row[field] <= 2_147_483_647:
                            raise ValueError(f"{field} must be a recorded nonnegative integer.")
                    if row["stockout"] not in ("0", "1"):
                        raise ValueError("stockout must be 0 or 1; unknown supply coverage cannot be treated as zero demand.")
                    row["stockout"] = row["stockout"] == "1"
                    row["facility_id"] = int(row["facility_id"])
                    if row["facility_id"] < 1:
                        raise ValueError("A positive facility_id is required for medicine records.")
                    if row["stock_as_of"]:
                        date.fromisoformat(row["stock_as_of"])
                    med_key = (month, row["facility_id"], row["medicine"].casefold(), row["dosage"].casefold(), row["form"].casefold())
                    if med_key in medicine_keys:
                        raise ValueError("Duplicate monthly medicine usage for this facility and formulation.")
                    medicine_keys.add(med_key)
                records.append(row)
            except (ValueError, TypeError) as failure:
                raise ValueError(f"Row {number}: {failure}") from failure
        if not records:
            raise ValueError("The CSV has no records.")
        return records
    except (UnicodeError, csv.Error, ValueError) as failure:
        raise serializers.ValidationError({"file": str(failure)}) from failure


def import_live_cases(records):
    """Insert new monthly GIS reports only. Never overwrite existing observations."""
    diseases = {item.pk: item for item in Disease.objects.using("gis").all()}
    puroks = {item.pk: item for item in PurokBoundary.objects.using("gis").all()}
    from core.analytics.stock_forecast import available_facilities
    facilities = available_facilities(None)
    variants = {stock_variant(item) for item in Medicine.objects.all()}
    unique = {}
    for row in records:
        disease, purok = diseases.get(row["disease_id"]), puroks.get(row["purok_fid"])
        if (not disease or not purok or disease.disease_name.casefold() != row["disease"].casefold()
                or purok.barangay.casefold() != row["barangay"].casefold()
                or "[demo]" in disease.disease_name.lower() or "synthetic" in disease.category.lower()):
            raise serializers.ValidationError({"file": "Disease/purok IDs and names must match the live GIS catalog. Synthetic conditions are excluded."})
        unique[(row["month"], disease.pk, purok.pk)] = row["cases"]
        if row["medicine"]:
            facility = facilities.get(row["facility_id"])
            variant = stock_variant(SimpleNamespace(name=row["medicine"], dosage=row["dosage"], medicine_type=row["form"]))
            if not facility or facility[0].facility_type != "bhc" or facility[1].casefold() != row["barangay"].casefold() or variant not in variants:
                raise serializers.ValidationError({"file": "Medicine usage requires an existing BHC in the reported barangay and a catalog medicine with matching strength/form."})
    with transaction.atomic(using="gis"), connections["gis"].cursor() as cursor:
        cursor.execute("LOCK TABLE disease_cases IN SHARE ROW EXCLUSIVE MODE")
        for (month, disease_id, purok_id), cases in unique.items():
            cursor.execute("SELECT 1 FROM disease_cases WHERE disease_id=%s AND purok_fid=%s AND case_date >= %s AND case_date < %s LIMIT 1",
                           [disease_id, purok_id, month, shift_month(date.fromisoformat(month), 1)])
            if cursor.fetchone():
                raise serializers.ValidationError({"file": "A selected month already contains GIS reports. No records were overwritten or added."})
        cursor.execute("SELECT COALESCE(MAX(id),0) FROM disease_cases")
        identifier = cursor.fetchone()[0]
        cursor.executemany("INSERT INTO disease_cases (id,disease_id,purok_fid,case_date,total_cases) VALUES (%s,%s,%s,%s,%s)",
                           [(identifier + index, disease_id, purok, month, quantity)
                            for index, ((month, disease_id, purok), quantity) in enumerate(unique.items(), 1)])


def batch_label(batch):
    months = sorted({row["month"] for row in batch.records})
    last = date.fromisoformat(months[-1]) if months else None
    return {"id": batch.pk, "name": batch.name, "is_test": batch.is_test, "source_reference": batch.source_reference,
            "rows": len(batch.records), "status": batch.status, "created_at": batch.created_at,
            "coverage_start": months[0] if months else None,
            "coverage_end": last.replace(day=calendar.monthrange(last.year, last.month)[1]).isoformat() if last else None,
            "coverage_months": len(months)}


@api_view(["GET", "POST"])
@permission_classes([CHOOnly])
def imports(request):
    if request.method == "GET":
        template = request.query_params.get("template")
        if template:
            content = sample_csv() if template == "test" else ",".join(FIELDS) + "\r\n"
            response = HttpResponse(content, content_type="text/csv; charset=utf-8")
            response["Content-Disposition"] = f'attachment; filename="medicena_{"test_data" if template == "test" else "import_template"}.csv"'
            return response
        return Response([batch_label(row) for row in AnalyticsImportBatch.objects.order_by("-pk")[:30]])
    if request.data.get("mode", "test") not in ("test", "verified"):
        raise serializers.ValidationError({"mode": "Choose test or verified."})
    is_test = request.data.get("mode", "test") == "test"
    reference = str(request.data.get("source_reference", "")).strip()
    if not is_test and (request.data.get("verified") != "true" or not reference):
        raise serializers.ValidationError({"verified": "Confirm CHO source verification and enter its reference before a live import."})
    records = parse_csv(request.FILES.get("file"), is_test)
    for row in records:
        row["paired_verified"] = not is_test and request.data.get("coverage_verified") == "true"
    # Keep an audit record even if the separate GIS transaction is rejected/unavailable.
    batch = AnalyticsImportBatch.objects.create(name=str(request.data.get("name", "Imported reports"))[:150] or "Imported reports",
        is_test=is_test, source_reference=reference[:255] or "Synthetic test upload — not public-health evidence",
        records=records, uploaded_by=request.user, status="ready" if is_test else "pending")
    if not is_test:
        try:
            import_live_cases(records)
        except (ConnectionDoesNotExist, DatabaseError, ImproperlyConfigured) as failure:
            batch.status = "rejected"
            batch.save(update_fields=["status"])
            raise serializers.ValidationError({"file": "The GIS database is unavailable or rejected these reports. No GIS records were imported."}) from failure
        except Exception:
            batch.status = "rejected"
            batch.save(update_fields=["status"])
            raise
        batch.status = "applied"
        batch.save(update_fields=["status"])
    return Response(batch_label(batch), status=201)


def paired_medicine_forecast(cases, units, series, start, end, horizon):
    """Fit units=c+d*cases and backtest using forecast, never future observed, cases."""
    pairs = [(month, cases[month], units[month]) for month in sorted(cases.keys() & units.keys())]
    result = {"status": "insufficient_data", "method": "Linear Regression (cases → medicine units)", "paired_months": len(pairs), "forecasts": [], "coefficients": {}, "evaluation": forecast_error_metrics([])}
    if len(pairs) < 18 or series["status"] != "ready":
        result["reason"] = "At least 18 matching complete periods and an available disease forecast are needed for an evaluated case-to-medicine model."
        return result
    try:
        coefficients = least_squares([[1, cases] for _, cases, _ in pairs], [units for _, _, units in pairs])
        if coefficients[1] < 0:
            raise ValueError("The fitted case-to-usage association is negative; review the inputs before using it for supply planning.")
        evaluation = []
        for index in range(max(12, len(pairs) - 6), len(pairs)):
            month, actual_cases, actual_units = pairs[index]
            past = pairs[:index]
            cutoff = month - timedelta(days=1)
            case_fit = monthly_forecast({day: value for day, value, _ in past}, start, cutoff, 1)
            if not case_fit["forecasts"]:
                continue
            fit = least_squares([[1, value] for _, value, _ in past], [value for _, _, value in past])
            estimate = predict(fit, [1, case_fit["forecasts"][0]["predicted"]])
            # Compare medicine forecasts with past dispensing on the same test months.
            past_units = {day: value for day, _, value in past}
            baseline = past_units.get(shift_month(month, -12), past_units.get(shift_month(month, -1)))
            evaluation.append({"month": month.isoformat(), "actual": actual_units, "predicted": round(estimate, 4), "baseline": baseline})
        if len(evaluation) < 3:
            raise ValueError("More matching consecutive periods are needed for chronological evaluation.")
        result.update(status="ready", reason="Predictive association from matching imported case/usage periods; not a dosing rule.",
            coefficients={"intercept": round(coefficients[0], 8), "cases": round(coefficients[1], 8)},
            forecasts=[{"month": row["month"], "predicted": round(predict(coefficients, [1, row["predicted"]]), 4)} for row in series["forecasts"]],
            evaluation={"method": "Chronological end-to-end test using predicted cases",
                        **forecast_error_metrics(evaluation)})
    except ValueError as failure:
        result["status"], result["reason"] = "review_required", str(failure)
    return result


def test_analysis(batch, filters):
    """Forecast imported test observations without writing live GIS or inventory data."""
    records = batch.records
    start, end, horizon = filters["start"], filters["end"], filters["horizon"]
    selected = [row for row in records if start <= date.fromisoformat(row["month"]) <= end
                and (not filters["barangay"] or row["barangay"] == filters["barangay"])
                and (not filters["disease_id"] or row["disease_id"] == filters["disease_id"])]
    groups, used = {}, set()
    for row in selected:
        key = (row["disease_id"], row["disease"], row["barangay"])
        groups.setdefault(key, defaultdict(int))
        identity = (row["month"], row["disease_id"], row["purok_fid"])
        if identity not in used:
            groups[key][date.fromisoformat(row["month"])] += row["cases"]
            used.add(identity)
    diseases = [{"disease_id": key[0], "disease": key[1], "barangay": key[2], **monthly_forecast(observations, start, end, horizon),
                 "source_verified": False, "source_reference": batch.source_reference, "is_test": True} for key, observations in groups.items()]
    medicines = []
    med_groups = defaultdict(list)
    for row in selected:
        if row["medicine"]:
            med_groups[(row["facility_id"], row["medicine"], row["dosage"], row["form"])].append(row)
    policy, today = stock_policy(), timezone.localdate()
    for index, (key, rows) in enumerate(med_groups.items(), 1):
        rows.sort(key=lambda row: row["month"])
        latest = rows[-1]
        variant = hashlib.sha256(str((batch.pk, key)).encode()).hexdigest()
        if filters.get("facility_id") and str(key[0]) != str(filters["facility_id"]):
            continue
        if filters.get("variant") and variant != filters["variant"]:
            continue
        if filters.get("category") and filters["category"] != "Test medicine":
            continue
        usage = {date.fromisoformat(row["month"]): row["units_dispensed"] for row in rows}
        forecast = monthly_forecast(usage, start, end, horizon)
        disease = next((item for item in diseases if item["barangay"] == latest["barangay"] and item["disease_id"] == latest["disease_id"]), None)
        cases = groups[(latest["disease_id"], latest["disease"], latest["barangay"])]
        paired = paired_medicine_forecast(cases, usage, disease, start, end, horizon) if disease else None
        if any(row["stockout"] for row in rows):
            forecast.update(status="stockout_history", forecasts=[], reason="Stockout periods may understate demand. Review the usage series before forecasting.")
            if paired:
                paired.update(status="stockout_history", forecasts=[], reason=forecast["reason"])
        planning = {**forecast, "forecasts": paired["forecasts"]} if paired and paired["status"] == "ready" else forecast
        stock = latest["usable_stock"]
        as_of = latest["stock_as_of"]
        item = {"current_lots": [(today + timedelta(days=730), stock)] if stock is not None and as_of == today.isoformat() else [],
                "lots": [{"quantity": stock}] if stock is not None else [], "reservations": 0, "incoming": [],
                "unknown_stock": 0, "expired_stock": 0, "pending_transfer_units": 0, "overdue_transfers": 0}
        recent = [row for row in rows if shift_month(today, -3) <= date.fromisoformat(row["month"]) < today.replace(day=1)]
        days = sum(calendar.monthrange(date.fromisoformat(row["month"]).year, date.fromisoformat(row["month"]).month)[1] for row in recent)
        daily_rate = sum(row["units_dispensed"] for row in recent) / days if days else None
        stock_result = calculate_stock(item, planning, {}, today, end if as_of == today.isoformat() else date.min, {}, policy, observed_daily_rate=daily_rate)
        baseline = sum(row["predicted"] for row in forecast["forecasts"]) if forecast["status"] == "ready" else None
        medicines.append({"facility_id": key[0], "facility": latest["barangay"] + " BHC (test)", "facility_type": "bhc", "barangay": latest["barangay"],
            "medicine_id": index, "medicine": key[1], "dosage": key[2], "medicine_type": key[3], "variant_key": variant, "category": "Test medicine",
            **stock_result, "baseline_demand": baseline, "additional_demand": stock_result["forecast_total_units"] - baseline if stock_result["forecast_total_units"] is not None and baseline is not None else None,
            "consumption_forecast": forecast, "case_usage_forecast": paired, "request_forecast": monthly_forecast({}, start, end, horizon),
            "stock_as_of": as_of or None, "historical_cutoff": end != today, "lots": [], "review_id": None, "review_status": None,
            "review_label": "Test calculation — no live review", "alert_id": None, "review_notes": "", "related_diseases": [],
            "allocation_reason": "Test stock snapshot; no real inventory or orders are changed.", "replenishment_requests": [], "is_test": True})
    return {"filters": filters, "diseases": diseases, "medicines": medicines, "gis_status": "test", "is_test": True,
            "dataset": batch_label(batch), "generated_at": timezone.now(), "policy": policy,
            "provenance": "SYNTHETIC TEST DATA. Forecast results are separate from live GIS and inventory. CHO demo review and in-app advisory notifications are handled in the isolated demo workspace; SMS is disabled.",
            "limitations": ["Test data demonstrates software behavior; it does not establish real-world accuracy.",
                            "The medicine model uses aggregate matching periods, not clinical dose recommendations.",
                            "Real forecasts require verified CHO reports and comparable dispensing records."],
            "summary": {"disease_series": len(diseases), "disease_forecasts_ready": sum(item["status"] == "ready" for item in diseases),
                        "medicine_series": len(medicines), "medicine_forecasts_ready": sum(item["consumption_forecast"]["status"] == "ready" for item in medicines)}}
