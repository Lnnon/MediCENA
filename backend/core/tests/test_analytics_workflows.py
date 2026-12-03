from datetime import date, timedelta
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

from django.db.utils import ConnectionDoesNotExist
from django.test import TestCase, override_settings
from django.utils import timezone
from rest_framework.test import APIClient

from core.models.analytics import (
    AnalyticsPlanningPolicy,
    DiseaseSourceApproval,
    DiseaseSurveillanceSignal,
    MedicineStockMovement,
    StockAlert,
    StockRecommendationReview,
)
from core.analytics.forecast_service import build_disease_series, build_forecast_analysis, shift_month
from core.models.facilities import Facility
from core.models.medicines import Medicine, MedicineInventory, MedicineRequest, PatientMedicineDistribution, PatientMedicineRequest
from core.models.patients import PatientProfile
from core.models.accounts import StaffProfile, User
from core.models.notifications import SystemNotification
from core.analytics.stock_forecast import disease_uplift, projected_supply
from core.analytics.surveillance_service import refresh_surveillance, screening_evidence
from core.tests.receipt_fixtures import confirm_receipt


PLANNING = {
    "observation_days": 90, "lead_time_days": 10, "safety_stock_units": 5,
    "target_coverage_days": 30, "low_days": 14, "critical_days": 7,
}


@override_settings(MEDICINE_PLANNING_POLICY=PLANNING, SMS_PROVIDER="disabled")
class AnalyticsWorkflowTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.cho = Facility.objects.create(name="QA CHO", facility_type="cho")
        cls.north = Facility.objects.create(name="North BHC", facility_type="bhc")
        cls.south = Facility.objects.create(name="South BHC", facility_type="bhc")
        cls.staff = {}
        for role, facility, barangay, username in [
            ("cho", cls.cho, "", "cho"), ("pharmacist", cls.cho, "", "pharmacist"),
            ("bhc", cls.north, "North", "north"), ("bhc", cls.south, "South", "south"),
            ("pharmacist", cls.south, "", "unassigned"), ("doctor", cls.cho, "", "doctor"),
        ]:
            user = User.objects.create_user(username=username, role=role)
            StaffProfile.objects.create(user=user, facility=facility, barangay_designation=barangay)
            cls.staff[username] = user
        patient_user = User.objects.create_user(username="test_patient", role=User.Role.PATIENT)
        cls.patient = PatientProfile.objects.create(user=patient_user, barangay="North", primary_facility=cls.north)

    def login(self, account):
        client = APIClient()
        client.force_authenticate(self.staff[account])
        return client

    def test_rolling_usage_uses_dispensing_across_lots_with_expiry_and_facility_scope(self):
        today = date(2026, 6, 30)
        first = Medicine.objects.create(name="Paracetamol", dosage="500 mg", medicine_type="Tablet", batch_number="first", expiry_date=date(2027, 1, 1))
        second = Medicine.objects.create(name="paracetamol", dosage="500mg", medicine_type="tablet", batch_number="second", expiry_date=date(2026, 6, 1))
        unknown = Medicine.objects.create(name="Paracetamol", dosage="500mg", medicine_type="Tablet", batch_number="unknown")
        MedicineInventory.objects.create(facility=self.north, medicine=first, quantity=8)
        MedicineInventory.objects.create(facility=self.north, medicine=second, quantity=50)
        MedicineInventory.objects.create(facility=self.north, medicine=unknown, quantity=40)
        MedicineInventory.objects.create(facility=self.south, medicine=first, quantity=80)
        for month in range(1, 13):
            observation = shift_month(date(2025, 7, 1), month - 1)
            row = PatientMedicineDistribution.objects.create(
                patient=self.patient, facility=self.north, medicine=first if month % 2 else second, distributed_by=self.staff["north"], quantity=30,
            )
            PatientMedicineDistribution.objects.filter(pk=row.pk).update(distributed_at=timezone.make_aware(timezone.datetime(observation.year, observation.month, 5)))
        dispatched = MedicineRequest.objects.create(
            medicine=first, source_facility=self.north, requested_by=self.staff["north"], quantity=10,
            status=MedicineRequest.Status.DISPATCHED, dispatched_at=timezone.make_aware(timezone.datetime(2026, 6, 29)),
        )
        MedicineRequest.objects.create(medicine=first, source_facility=self.north, requested_by=self.staff["north"], quantity=100)
        self.assertEqual(dispatched.quantity, 10)
        real_localdate = timezone.localdate
        with patch("core.analytics.forecast_service.DiseaseCase.objects.using", side_effect=ConnectionDoesNotExist), patch(
            "django.utils.timezone.localdate", side_effect=lambda value=None: real_localdate(value) if value else today
        ):
            filters = {"start_date": "2025-07-01", "end_date": "2026-06-30", "horizon": 1, "barangay": "South"}
            result = build_forecast_analysis(filters, self.staff["north"])
            self.assertEqual(len(result["medicines"]), 1)
            row = result["medicines"][0]
            self.assertEqual(row["usable_stock"], 8)
            self.assertEqual(row["expired_stock"], 50)
            self.assertEqual(row["unknown_expiry_stock"], 40)
            self.assertEqual(row["forecast_total_units"], 30)
            self.assertEqual(row["average_daily_usage"], 1)
            self.assertEqual(row["reorder_point"], 15)
            self.assertEqual(row["days_of_supply"], 8)
            self.assertEqual(row["stock_risk"], "low")
            self.assertEqual(row["confirmed_in_transit_units"], 10)
            self.assertEqual(row["pending_transfer_units"], 100)
            self.assertEqual(row["net_available_stock"], 18)
            self.assertEqual(row["suggested_restock"], 17)
            self.assertEqual(result["gis_status"], "unavailable")

    def test_disease_demand_requires_reviewed_factor_and_verified_fresh_observations(self):
        item = {"barangay": "North"}
        associations = [SimpleNamespace(disease_id=1, usage_factor=0.5, association_type="Review", usage_assumptions="Reviewed dispensing records")]
        series = {"disease": "Test", "source_verified": False, "status": "ready",
                  "history": [{"actual": 10}], "forecasts": [{"month": "2026-07-01", "predicted": 18}]}
        records = {("north", 1): series}
        self.assertEqual(disease_uplift(item, associations, records)[0], {})
        series["source_verified"] = True
        self.assertEqual(disease_uplift(item, associations, records)[0], {"2026-07-01": 4})
        series["status"] = "stale_data"
        self.assertEqual(disease_uplift(item, associations, records)[0], {})

    def test_catalog_free_patient_referrals_do_not_break_analytics_endpoints(self):
        medicine = Medicine.objects.create(
            name="Paracetamol", dosage="500 mg", medicine_type="Tablet",
            expiry_date=timezone.localdate() + timedelta(days=300),
        )
        MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=20)
        MedicineRequest.objects.create(
            medicine=medicine, source_facility=self.north, requested_by=self.staff["north"], quantity=11,
        )
        for status, selected in ((MedicineRequest.Status.REQUESTED, None), (MedicineRequest.Status.APPROVED, medicine)):
            patient_request = PatientMedicineRequest.objects.create(
                patient=self.patient, bhc_facility=self.north, requested_by=self.staff["north"],
                medicine_name=medicine.name, quantity=3, status=PatientMedicineRequest.Status.REFERRED,
            )
            MedicineRequest.objects.create(
                medicine=None, reviewed_medicine={"name": medicine.name}, selected_medicine=selected,
                patient_request=patient_request, patient=self.patient, source_facility=self.north,
                requested_by=self.staff["north"], quantity=3, status=status,
                dispatch_facility=self.cho if selected else None,
            )
        with patch("core.analytics.forecast_service.DiseaseCase.objects.using", side_effect=ConnectionDoesNotExist):
            for account, endpoint in (
                ("cho", "/api/analytics/outbreaks/"),
                ("cho", "/api/analytics/outbreaks/?mode=forecast"),
                ("pharmacist", "/api/analytics/medicine/"),
                ("north", "/api/analytics/outbreaks/?mode=forecast"),
            ):
                with self.subTest(account=account, endpoint=endpoint):
                    response = self.login(account).get(endpoint)
                    self.assertEqual(response.status_code, 200, response.data)
                    report = response.data.get("forecast_analysis", response.data)
                    self.assertEqual(report["gis_status"], "unavailable")
                    row, = report["medicines"]
                    self.assertEqual(row["usable_stock"], 20)
                    self.assertEqual(row["pending_transfer_units"], 11)

    def test_direct_patient_release_is_usage_at_pharmacy_not_bhc_supply(self):
        recorded_day = timezone.localdate().replace(day=1) - timedelta(days=1)
        recorded_at = timezone.make_aware(timezone.datetime(recorded_day.year, recorded_day.month, recorded_day.day, 12))
        medicine = Medicine.objects.create(
            name="Paracetamol", dosage="500 mg", medicine_type="Tablet",
            expiry_date=timezone.localdate() + timedelta(days=300),
        )
        MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=20)
        MedicineInventory.objects.create(facility=self.cho, medicine=medicine, quantity=40)
        for status in (MedicineRequest.Status.APPROVED, MedicineRequest.Status.RELEASED):
            patient_request = PatientMedicineRequest.objects.create(
                patient=self.patient, bhc_facility=self.north, requested_by=self.staff["north"],
                medicine_name=medicine.name, quantity=3,
                status=PatientMedicineRequest.Status.RECEIVED if status == MedicineRequest.Status.RELEASED else PatientMedicineRequest.Status.REFERRED,
            )
            referral = MedicineRequest.objects.create(
                medicine=medicine, selected_medicine=medicine, dispatch_facility=self.cho,
                patient_request=patient_request, patient=self.patient, source_facility=self.north,
                requested_by=self.staff["north"], quantity=3, status=status,
                received_at=recorded_at if status == MedicineRequest.Status.RELEASED else None,
            )
            MedicineRequest.objects.filter(pk=referral.pk).update(created_at=recorded_at)
            if status == MedicineRequest.Status.RELEASED:
                distribution = PatientMedicineDistribution.objects.create(
                    request=patient_request, patient=self.patient, facility=self.cho,
                    medicine=medicine, distributed_by=self.staff["pharmacist"], quantity=3,
                )
                PatientMedicineDistribution.objects.filter(pk=distribution.pk).update(distributed_at=recorded_at)
        # Older referrals credited BHC inventory and still reserve that stock for pickup.
        legacy = PatientMedicineRequest.objects.create(
            patient=self.patient, bhc_facility=self.north, requested_by=self.staff["north"],
            medicine_name=medicine.name, quantity=2, status=PatientMedicineRequest.Status.AVAILABLE,
        )
        transfer = MedicineRequest.objects.create(
            medicine=medicine, patient_request=legacy, patient=self.patient, source_facility=self.north,
            requested_by=self.staff["north"], quantity=2, status=MedicineRequest.Status.RELEASED, received_at=recorded_at,
        )
        MedicineRequest.objects.filter(pk=transfer.pk).update(created_at=recorded_at)
        with patch("core.analytics.forecast_service.DiseaseCase.objects.using", side_effect=ConnectionDoesNotExist):
            response = self.login("cho").get("/api/analytics/outbreaks/?mode=forecast")
        self.assertEqual(response.status_code, 200, response.data)
        rows = {row["facility_id"]: row for row in response.data["medicines"]}
        bhc, pharmacy = rows[self.north.pk], rows[self.cho.pk]
        self.assertEqual(bhc["pending_transfer_units"], 0)
        self.assertEqual(sum(point["quantity"] for point in bhc["receipt_history"]), 2)
        self.assertEqual(sum(point["actual"] or 0 for point in bhc["request_forecast"]["history"]), 2)
        self.assertEqual(bhc["reserved_stock"], 2)
        self.assertEqual(bhc["available_stock"], 18)
        self.assertEqual(sum(point["actual"] or 0 for point in pharmacy["consumption_forecast"]["history"]), 3)
        self.assertEqual(pharmacy["usage_days_with_activity"], 1)
        self.assertAlmostEqual(pharmacy["average_daily_usage"], 3 / PLANNING["observation_days"], places=4)

    def test_in_transit_stock_and_expiry_are_applied_on_their_dates(self):
        day = date(2026, 6, 1)
        supply = projected_supply(
            [(day, 4), (day + timedelta(days=10), 8)], [(day + timedelta(days=2), day + timedelta(days=9), 6)], 2,
            [(day + timedelta(days=offset), 3) for offset in range(3)],
        )
        self.assertEqual(supply, {"confirmed_incoming": 6, "expiring_unused_stock": 0, "projected_balance": 7, "shortage_date": None})
        expires_unused = projected_supply([(day, 10)], [], 0, [(day, 1), (day + timedelta(days=1), 1)])
        self.assertEqual(expires_unused["expiring_unused_stock"], 9)
        self.assertEqual(expires_unused["projected_balance"], -1)
        self.assertEqual(expires_unused["shortage_date"], "2026-06-02")

    def test_scoped_alerts_are_deduplicated_and_reviews_require_pharmacist(self):
        medicine = Medicine.objects.create(name="Test", dosage="10 mg", medicine_type="Tablet", expiry_date=timezone.localdate() + timedelta(days=30))
        lot = MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=0)
        self.assertEqual(refresh_surveillance(include_disease=False)["new_stock_alerts"], 1)
        self.assertEqual(refresh_surveillance(include_disease=False)["new_stock_alerts"], 0)
        alert = StockAlert.objects.get()
        recipients = SystemNotification.objects.filter(object_type="stock_alert").values_list("recipient_id", flat=True)
        self.assertCountEqual(recipients, [self.staff["north"].pk, self.staff["pharmacist"].pk])
        review = StockRecommendationReview.objects.create(alert=alert, quantity=10, evidence=alert.snapshot)
        endpoint = f"/api/analytics/restock/{review.pk}/review/"
        for role in ("cho", "north", "doctor", "unassigned"):
            self.assertEqual(self.login(role).post(endpoint, {"decision":"verified", "notes":"Reviewed"}).status_code, 403)
        values = {"decision": "verified", "notes": "Reviewed", "quantity": review.quantity}
        self.assertEqual(self.login("pharmacist").post(endpoint, values).status_code, 400)
        with patch("core.views.analytics.current_stock_plan", return_value={"suggested_restock": 10}):
            result = self.login("pharmacist").post(endpoint, values)
        self.assertEqual(result.status_code, 200, result.data)
        review.refresh_from_db()
        lot.refresh_from_db()
        self.assertEqual(review.reviewer, self.staff["pharmacist"])
        self.assertEqual(lot.quantity, 0)
        forecast = self.login("pharmacist").get("/api/analytics/medicine/").data
        self.assertEqual(forecast["diseases"], [])
        self.assertEqual(forecast["medicines"][0]["stock_risk"], "out_of_stock")
        self.assertIsNone(forecast["medicines"][0]["days_of_supply"])
        self.assertIsNone(forecast["medicines"][0]["forecast_total_units"])

    def test_signal_notice_requires_cho_verification_publication_and_correct_bhc(self):
        today = timezone.localdate()
        period = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
        signal = DiseaseSurveillanceSignal.objects.create(disease_id=1, disease_name="Test disease", barangay="North", period=period, evidence={"cases":20})
        endpoint = f"/api/analytics/signals/{signal.pk}/review/"
        cho = self.login("cho")
        post = lambda account, decision: account.post(endpoint, {"decision": decision, "notes": "Checked source."})
        self.assertEqual(post(cho, "notified").status_code, 400)
        self.assertEqual(post(self.login("pharmacist"), "verified").status_code, 403)
        self.assertEqual(post(cho, "under_review").status_code, 200)
        self.assertEqual(post(cho, "verified").status_code, 200)
        self.assertFalse(SystemNotification.objects.filter(object_type="surveillance_signal").exists())
        for _ in range(2):
            self.assertEqual(post(cho, "notified").status_code, 200)
        recipients = SystemNotification.objects.filter(object_type="surveillance_signal").values_list("recipient_id", flat=True)
        self.assertCountEqual(recipients, [self.staff["north"].pk, self.patient.user_id])
        self.assertEqual(SystemNotification.objects.get(object_type="surveillance_signal", recipient=self.staff["north"]).target_page, "healthMap")
        self.assertEqual(SystemNotification.objects.get(object_type="surveillance_signal", recipient_id=self.patient.user_id).target_page, "notifications")
        self.assertEqual(signal.decisions.count(), 3)
        self.assertEqual(self.login("south").get("/api/gis/monitoring-layers/?barangay=North").data["signals"], [])
        self.assertEqual(len(self.login("north").get("/api/gis/monitoring-layers/?barangay=South").data["signals"]), 1)
        self.assertEqual(self.login("doctor").get("/api/gis/monitoring-layers/").status_code, 403)

    def test_no_signal_is_inferred_from_missing_months(self):
        from core.analytics.forecast_service import shift_month
        period = date(2026, 9, 1)
        history = [{"month": shift_month(period, -i).isoformat(), "actual": 20 if i == 0 else 3} for i in range(7)]
        series = {"history": history, "source_verified": False}
        evidence = screening_evidence(series, period)
        self.assertTrue(evidence["unusual"])
        self.assertEqual(evidence["baseline"], 3)
        history[3]["actual"] = None
        self.assertIsNone(screening_evidence(series, period))

    def test_dispensing_logs_actual_lot_and_refreshes_after_commit(self):
        medicine = Medicine.objects.create(name="Test", dosage="10 mg", medicine_type="Tablet", batch_number="QA-lot", expiry_date=timezone.localdate() + timedelta(days=30))
        MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=2)
        with self.captureOnCommitCallbacks(execute=True):
            result = self.login("north").post("/api/patient-medicine-distributions/", {"patient": self.patient.pk, "medicine": medicine.pk, "quantity": 2})
        self.assertEqual(result.status_code, 201, result.data)
        movement = MedicineStockMovement.objects.get()
        self.assertEqual(movement.kind, MedicineStockMovement.Kind.DISPENSE)
        self.assertEqual(movement.quantity_change, -2)
        self.assertEqual(movement.lot_snapshot["batch"], "QA-lot")
        self.assertEqual(StockAlert.objects.count(), 1)



    def test_planning_settings_permissions_validation_and_revision_conflicts(self):
        endpoint = "/api/analytics/planning-policy/"
        for role in ("north", "south", "doctor", "unassigned"):
            self.assertEqual(self.login(role).get(endpoint).status_code, 403)
        before = self.login("cho").get(endpoint).data
        values = {**before["values"], "revision": before["revision"], "reason": "Reviewed supplier lead time", "lead_time_days": 12}
        invalid = self.login("pharmacist").patch(endpoint, {**values, "critical_days": 20, "low_days": 10})
        self.assertEqual(invalid.status_code, 400)
        saved = self.login("pharmacist").patch(endpoint, values)
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertEqual(saved.data["values"]["lead_time_days"], 12)
        self.assertEqual(saved.data["reviewer"], "pharmacist")
        self.assertEqual(self.login("cho").patch(endpoint, values).status_code, 400)
        self.assertEqual(AnalyticsPlanningPolicy.objects.count(), 1)

    def test_unverified_disease_series_retains_observations_and_backtest_but_withholds_predictions(self):
        today = timezone.localdate()
        last_complete = today.replace(day=1) - timedelta(days=1)
        months = [shift_month(last_complete, -offset) for offset in range(12, -1, -1)]
        records = MagicMock()
        records.filter.return_value = records
        records.exclude.return_value = records
        records.count.return_value = 0
        records.annotate.return_value = records
        records.values.return_value = records
        records.order_by.return_value = records
        rows = [{"disease_id": 1, "disease__disease_name": "QA disease", "purok__barangay": "North", "month": month, "cases": 5 + index} for index, month in enumerate(months)]
        records.iterator.side_effect = lambda **kwargs: iter(rows)
        filters = {"start": months[0], "end": today, "horizon": 3, "barangay": "", "disease_id": None}
        with patch("core.analytics.forecast_service.DiseaseCase.objects.using", return_value=records):
            item = build_disease_series(filters)[0][0]
            self.assertEqual(item["status"], "unverified_source")
            self.assertEqual(item["forecasts"], [])
            self.assertEqual(item["observed_months"], 13)
            self.assertEqual(item["evaluation"]["test_months"], 4)
            DiseaseSourceApproval.objects.create(disease_id=1, barangay="North", fingerprint=item["source_fingerprint"], reviewer=self.staff["cho"], source_reference="Verified QA register")
            approved = build_disease_series(filters)[0][0]
            self.assertEqual(approved["status"], "ready")
            self.assertEqual(len(approved["forecasts"]), 3)
            rows[-1]["cases"] += 1
            changed = build_disease_series(filters)[0][0]
            self.assertFalse(changed["source_verified"])
            self.assertEqual(changed["forecasts"], [])

    def test_detected_signal_notifies_only_cho_once_and_never_publishes_automatically(self):
        today = timezone.localdate()
        period = (today.replace(day=1) - timedelta(days=1)).replace(day=1)
        series = {
            "disease_id": 1, "disease": "QA disease", "barangay": "North", "source_verified": False,
            "history": [{"month": shift_month(period, -i).isoformat(), "actual": 40 if i == 0 else 5} for i in range(7)],
        }
        with patch("core.analytics.surveillance_service.build_disease_series", return_value=([series], 0, "available")):
            for _ in range(2):
                refresh_surveillance(include_stock=False)
        notices = SystemNotification.objects.filter(object_type="surveillance_signal")
        self.assertEqual(notices.count(), 1)
        self.assertEqual(notices.get().recipient, self.staff["cho"])
        self.assertEqual(notices.get().title, "Unusual Disease Trend Detected")
        self.assertEqual(notices.get().target_page, "analytics")
        self.assertFalse(DiseaseSurveillanceSignal.objects.get().decisions.exists())

    def test_reviewed_request_uses_existing_supply_workflow_and_retries_do_not_duplicate(self):
        medicine = Medicine.objects.create(name="QA stock", dosage="500 mg", medicine_type="Tablet", expiry_date=timezone.localdate() + timedelta(days=300))
        lot = MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=0)
        pharmacy_stock = MedicineInventory.objects.create(facility=self.cho, medicine=medicine, quantity=1200)
        from core.services.stock_ledger import stock_variant
        alert = StockAlert.objects.create(facility=self.north, variant_key=stock_variant(medicine), snapshot={"medicine": medicine.name})
        review = StockRecommendationReview.objects.create(alert=alert, quantity=1200, evidence=alert.snapshot)
        endpoint = f"/api/analytics/restock/{review.pk}/request/"
        self.assertEqual(self.login("pharmacist").post(endpoint).status_code, 403)
        self.assertEqual(self.login("south").post(endpoint).status_code, 404)
        self.assertEqual(self.login("north").post(endpoint).status_code, 400)
        review.status = "verified"
        review.save(update_fields=["status"])
        with patch("core.views.analytics.current_stock_plan", return_value={"suggested_restock":1200, "medicine_id":medicine.pk}):
            first = self.login("north").post(endpoint)
            self.assertEqual(first.status_code, 200, first.data)
        replay = self.login("north").post(endpoint)
        self.assertEqual(replay.data, first.data)
        self.assertEqual(MedicineRequest.objects.count(), 2)
        self.assertEqual([row["quantity"] for row in first.data["requests"]], [1000, 200])
        lot.refresh_from_db()
        self.assertEqual(lot.quantity, 0)
        for row in first.data["requests"]:
            path = f"/api/medicine-requests/{row['id']}/"
            self.assertEqual(self.login("pharmacist").patch(path, {"status": "approved"}).status_code, 200)
            self.assertEqual(self.login("pharmacist").patch(path, {"status": "dispatched"}).status_code, 200)
            self.assertEqual(confirm_receipt(self.login("north"), path, row["quantity"]).status_code, 200)
        lot.refresh_from_db()
        pharmacy_stock.refresh_from_db()
        self.assertEqual(lot.quantity, 1200)
        self.assertEqual(pharmacy_stock.quantity, 0)
        self.assertEqual(MedicineStockMovement.objects.count(), 4)

    def test_disease_demand_alert_can_follow_a_low_stock_alert_without_duplicate_messages(self):
        from core.services.stock_ledger import stock_variant
        medicine = Medicine.objects.create(name="QA medicine", dosage="5 mg", medicine_type="Tablet", expiry_date=timezone.localdate() + timedelta(days=300))
        MedicineInventory.objects.create(facility=self.north, medicine=medicine, quantity=0)
        refresh_surveillance(include_disease=False)
        stock_notice_count = SystemNotification.objects.filter(object_type="stock_alert").count()
        row = build_forecast_analysis({}, self.staff["cho"])["medicines"][0]
        row.update(suggested_restock=20, disease_demand_risk=True, additional_demand=15)
        with patch("core.analytics.surveillance_service.medicine_analysis", return_value=[row]):
            refresh_surveillance(include_disease=False)
            refresh_surveillance(include_disease=False)
        self.assertEqual(SystemNotification.objects.filter(object_type="stock_alert").count(), stock_notice_count)
        recipients = SystemNotification.objects.filter(object_type="medicine_demand_alert").values_list("recipient_id", flat=True)
        self.assertCountEqual(recipients, [self.staff["cho"].pk, self.staff["pharmacist"].pk])
        review = StockRecommendationReview.objects.get()
        self.assertEqual(review.quantity, 20)
        review.status = "verified"
        review.save(update_fields=["status"])
        row["suggested_restock"] = 25
        with patch("core.analytics.surveillance_service.medicine_analysis", return_value=[row]):
            refresh_surveillance(include_disease=False)
        self.assertEqual(StockRecommendationReview.objects.count(), 2)
        review.refresh_from_db()
        self.assertEqual(review.quantity, 20)
        self.assertEqual(StockRecommendationReview.objects.get(status="pending").quantity, 25)


    def test_supply_requests_use_matching_usable_pharmacy_lots_and_transfer_the_actual_batch(self):
        old = Medicine.objects.create(name="QA formulation", medicine_type="Tablet", dosage="500mg", batch_number="old", expiry_date=timezone.localdate() - timedelta(days=5))
        current = Medicine.objects.create(name="QA formulation", medicine_type="Tablet", dosage="500 mg", batch_number="new", expiry_date=timezone.localdate() + timedelta(days=300))
        expired_stock = MedicineInventory.objects.create(facility=self.cho, medicine=old, quantity=100)
        available_stock = MedicineInventory.objects.create(facility=self.cho, medicine=current, quantity=20)
        supply = MedicineRequest.objects.create(medicine=old, source_facility=self.north, requested_by=self.staff["north"], quantity=10)
        path = f"/api/medicine-requests/{supply.pk}/"
        pharmacy = self.login("pharmacist")
        self.assertEqual(pharmacy.patch(path, {"status": "approved"}).status_code, 200)
        self.assertEqual(pharmacy.patch(path, {"status": "dispatched"}).status_code, 200)
        supply.refresh_from_db()
        self.assertEqual(supply.medicine_id, current.pk)
        self.assertEqual(confirm_receipt(self.login("north"), path, supply.quantity).status_code, 200)
        expired_stock.refresh_from_db()
        available_stock.refresh_from_db()
        self.assertEqual(expired_stock.quantity, 100)
        self.assertEqual(available_stock.quantity, 10)
        self.assertEqual(MedicineInventory.objects.get(facility=self.north, medicine=current).quantity, 10)


    def test_long_target_coverage_uses_a_sufficient_planning_horizon(self):
        from core.analytics.forecast_service import monthly_forecast
        from core.analytics.stock_forecast import calculate_stock, planning_horizon
        today = date(2026, 6, 30)
        policy = {**PLANNING, "target_coverage_days": 180}
        observations = {shift_month(date(2025, 7, 1), index): 30 for index in range(12)}
        item = {
            "current_lots": [(date(2027, 6, 30), 10)], "lots": [{"quantity": 10}],
            "incoming": [], "reservations": 0, "unknown_stock": 0, "expired_stock": 0,
            "pending_transfer_units": 0, "overdue_transfers": 0,
        }
        with override_settings(MEDICINE_PLANNING_POLICY=policy):
            horizon = planning_horizon()
        self.assertGreaterEqual(horizon, 7)
        daily_usage = {today: 90}
        short = monthly_forecast(observations, date(2025, 7, 1), today, 1)
        self.assertIsNone(calculate_stock(item, short, {}, today, today, daily_usage, policy)["suggested_restock"])
        full = monthly_forecast(observations, date(2025, 7, 1), today, horizon)
        stock = calculate_stock(item, full, {}, today, today, daily_usage, policy)
        self.assertIsNotNone(stock["suggested_restock"])
        self.assertEqual(stock["shortage_date"], "2026-07-11")
        self.assertEqual(item["current_lots"][0][1], 10)
