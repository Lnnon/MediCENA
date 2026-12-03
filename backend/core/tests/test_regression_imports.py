import csv
import io
from datetime import date, timedelta
from unittest.mock import patch

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from core.views.analytics_imports import FIELDS, paired_medicine_forecast, parse_csv, sample_csv
from core.models.analytics import AnalyticsImportBatch
from core.analytics.forecast_math import forecast_error_metrics, monthly_forecast, shift_month
from core.models.notifications import SystemNotification
from core.models.accounts import User


class RegressionMathTests(SimpleTestCase):
    def test_mae_reduction_matches_the_documented_worked_example(self):
        result = forecast_error_metrics([
            {"actual": 10, "predicted": 12, "baseline": 15},
            {"actual": 20, "predicted": 18, "baseline": 15},
            {"actual": 30, "predicted": 28, "baseline": 25},
        ])
        self.assertEqual(result["test_months"], 3)
        self.assertEqual(result["mae"], 2)
        self.assertEqual(result["rmse"], 2)
        self.assertEqual(result["baseline_mae"], 5)
        self.assertEqual(result["mae_reduction_percent"], 60)
        self.assertTrue(result["beats_baseline"])
        self.assertEqual(result["mae_reduction_reason"], "")

    def test_mae_reduction_retains_zero_and_negative_improvement(self):
        for forecast, expected in ((8, 0), (7, -50)):
            with self.subTest(forecast=forecast):
                result = forecast_error_metrics([{"actual": 10, "predicted": forecast, "baseline": 8}])
                self.assertEqual(result["mae_reduction_percent"], expected)
                self.assertFalse(result["beats_baseline"])

    def test_mae_reduction_is_unavailable_for_zero_baseline_or_missing_comparison(self):
        for observations in (
            [],
            [{"actual": 0, "predicted": 0, "baseline": 0}],
            [{"actual": 0, "predicted": 2, "baseline": 0}],
            [{"actual": 5, "predicted": 4}],
            [{"actual": 5, "predicted": 4, "baseline": 3}, {"actual": 6, "predicted": 4}],
        ):
            with self.subTest(observations=observations):
                result = forecast_error_metrics(observations)
                self.assertIsNone(result["mae_reduction_percent"])
                self.assertTrue(result["mae_reduction_reason"])

    def test_mae_reduction_uses_unrounded_errors(self):
        result = forecast_error_metrics([{"actual": 0, "predicted": .00002, "baseline": .00005}])
        self.assertEqual(result["mae_reduction_percent"], 60)

    def test_seasonal_linear_regression_retains_repeating_month_effect(self):
        start = date(2023, 1, 1)
        observations = {shift_month(start, index): 20 + index + (40 if shift_month(start, index).month == 11 else 0) for index in range(36)}
        result = monthly_forecast(observations, start, date(2025, 12, 31), 1)
        self.assertTrue(result["seasonal"])
        self.assertEqual(result["forecasts"][0]["predicted"], 56)
        self.assertAlmostEqual(result["coefficients"]["month_11"], 40)
        self.assertEqual(result["evaluation"]["mae"], 0)
        self.assertEqual(result["evaluation"]["mae_reduction_percent"], 100)

    def test_declining_and_zero_series_have_nonnegative_forecasts(self):
        start = date(2025, 1, 1)
        declining = {shift_month(start, index): 11 - index for index in range(12)}
        result = monthly_forecast(declining, start, date(2025, 12, 31), 3)
        self.assertEqual([row["predicted"] for row in result["forecasts"]], [0, 0, 0])
        result = monthly_forecast({month: 0 for month in declining}, start, date(2025, 12, 31), 1)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["forecasts"][0]["predicted"], 0)
        self.assertIsNone(result["evaluation"]["mae_reduction_percent"])
        self.assertIn("baseline MAE is zero", result["evaluation"]["mae_reduction_reason"])

    def test_case_to_medicine_pipeline_uses_learned_coefficient(self):
        start = date(2024, 1, 1)
        cases = {shift_month(start, index): 10 + index for index in range(24)}
        units = {month: 50 + 5 * count for month, count in cases.items()}
        disease = monthly_forecast(cases, start, date(2025, 12, 31), 1)
        result = paired_medicine_forecast(cases, units, disease, start, date(2025, 12, 31), 1)
        self.assertEqual(result["status"], "ready")
        self.assertEqual(result["coefficients"], {"intercept": 50, "cases": 5})
        self.assertEqual(result["forecasts"][0]["predicted"], 220)
        self.assertEqual(result["evaluation"]["test_months"], 6)
        self.assertEqual(result["evaluation"]["mae"], 0)
        self.assertEqual(result["evaluation"]["baseline_mae"], 60)
        self.assertEqual(result["evaluation"]["mae_reduction_percent"], 100)
        for point in result["evaluation"]["observations"]:
            prior_year = shift_month(date.fromisoformat(point["month"]), -12)
            self.assertEqual(point["baseline"], units[prior_year])

    def test_synthetic_file_cannot_be_reclassified_as_verified(self):
        file = SimpleUploadedFile("sample.csv", sample_csv().encode())
        from rest_framework.exceptions import ValidationError
        with self.assertRaises(ValidationError):
            parse_csv(file, False)


class AnalyticsImportTests(TestCase):
    def setUp(self):
        self.cho = User.objects.create_user(username="qa_import_cho", role=User.Role.CHO)
        self.client = APIClient()
        self.client.force_authenticate(self.cho)

    def upload(self, text=None, **options):
        return self.client.post("/api/analytics/imports/", {"file": SimpleUploadedFile("sample.csv", (sample_csv() if text is None else text).encode()), "mode": "test", "name": "QA test", **options}, format="multipart")

    def test_import_and_forecast_are_isolated_and_survive_reload(self):
        with patch("core.views.analytics_imports.connections") as gis:
            uploaded = self.upload()
            self.assertEqual(uploaded.status_code, 201, uploaded.data)
            gis.__getitem__.assert_not_called()
            identifier = uploaded.data["id"]
            result = self.client.get(f"/api/analytics/outbreaks/?mode=forecast&test_dataset_id={identifier}&horizon=3")
            self.assertEqual(result.status_code, 200, result.data)
            self.assertTrue(result.data["is_test"])
            self.assertEqual(len(result.data["diseases"]), 6)
            self.assertEqual(result.data["diseases"][0]["status"], "ready")
            self.assertIn("Linear Regression", result.data["diseases"][0]["method"])
            self.assertIn("mae_reduction_percent", result.data["diseases"][0]["evaluation"])
            medicine = result.data["medicines"][0]
            self.assertEqual(medicine["case_usage_forecast"]["status"], "ready")
            self.assertIn("mae_reduction_percent", medicine["consumption_forecast"]["evaluation"])
            self.assertIn("mae_reduction_percent", medicine["case_usage_forecast"]["evaluation"])
            self.assertIsNotNone(medicine["suggested_restock"])
            self.assertEqual(medicine["review_id"], None)
            scoped = self.client.get(f"/api/analytics/outbreaks/?mode=forecast&test_dataset_id={identifier}&barangay=Cotta&horizon=1")
            self.assertEqual(len(scoped.data["diseases"]), 3)
            self.assertEqual(scoped.data["diseases"][0]["barangay"], "Cotta")
            cotta = next(item for item in result.data["medicines"] if item["barangay"] == "Cotta")
            self.assertEqual(scoped.data["medicines"][0]["variant_key"], cotta["variant_key"])
        self.assertEqual(SystemNotification.objects.count(), 0)
        self.assertEqual(self.client.get("/api/analytics/imports/").data[0]["id"], identifier)

    def test_invalid_and_duplicate_months_leave_no_import(self):
        text = sample_csv()
        header, first, *_ = text.splitlines()
        for content in ("wrong,columns\n1,2", header + "\n" + first + "\n" + first):
            response = self.upload(content)
            self.assertEqual(response.status_code, 400, response.data)
        self.assertFalse(AnalyticsImportBatch.objects.exists())

    def test_test_file_never_reaches_live_gis(self):
        with patch("core.views.analytics_imports.import_live_cases") as live:
            response = self.upload(mode="verified", verified="true", source_reference="QA")
            self.assertEqual(response.status_code, 400)
            live.assert_not_called()
        self.assertEqual(self.upload(mode="verified").status_code, 400)

    def test_forecast_dates_keep_past_history_separate_from_future_horizon(self):
        uploaded = self.upload()
        identifier = uploaded.data["id"]
        today = timezone.localdate()
        future = today + timedelta(days=60)
        url = f"/api/analytics/outbreaks/?mode=forecast&test_dataset_id={identifier}"
        rejected = self.client.get("/api/analytics/outbreaks/", {"mode": "forecast", "test_dataset_id": identifier, "start_date": today.isoformat(), "end_date": future.isoformat(), "horizon": 2})
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("History cutoff must be today or earlier", str(rejected.data))
        self.assertIn("Forecast ahead", str(rejected.data))
        valid = self.client.get(url + "&horizon=2")
        self.assertEqual(valid.status_code, 200, valid.data)
        dataset = valid.data["dataset"]
        self.assertEqual(dataset["coverage_months"], 36)
        first = shift_month(today, -36)
        self.assertEqual(dataset["coverage_start"], first.isoformat())
        last_complete = today.replace(day=1) - timedelta(days=1)
        self.assertEqual(dataset["coverage_end"], last_complete.isoformat())
        forecast = self.client.get("/api/analytics/outbreaks/", {"mode": "forecast", "test_dataset_id": identifier, "start_date": first.isoformat(), "end_date": last_complete.isoformat(), "horizon": 2})
        self.assertEqual(forecast.status_code, 200, forecast.data)
        predictions = forecast.data["diseases"][0]["forecasts"]
        self.assertEqual([row["month"] for row in predictions], [today.replace(day=1).isoformat(), shift_month(today, 1).isoformat()])

    def test_stockout_usage_withholds_medicine_forecast(self):
        rows = list(csv.DictReader(io.StringIO(sample_csv())))
        next(row for row in reversed(rows) if row["medicine"] and row["barangay"] == "Cotta")["stockout"] = "1"
        output = io.StringIO()
        writer = csv.DictWriter(output, fieldnames=FIELDS)
        writer.writeheader()
        writer.writerows(rows)
        uploaded = self.upload(output.getvalue())
        response = self.client.get(f'/api/analytics/outbreaks/?mode=forecast&test_dataset_id={uploaded.data["id"]}')
        medicine = next(row for row in response.data["medicines"] if row["barangay"] == "Cotta")
        self.assertEqual(medicine["consumption_forecast"]["status"], "stockout_history")
        self.assertIsNone(medicine["suggested_restock"])

    def test_import_is_cho_only_and_sample_download_has_no_patient_data(self):
        response = self.client.get("/api/analytics/imports/?template=test")
        self.assertEqual(response.status_code, 200)
        self.assertIn(b"dataset_kind,month", response.content)
        for role in (User.Role.BHC, User.Role.PHARMACIST, User.Role.DOCTOR, User.Role.PATIENT):
            user = User.objects.create_user(username="qa_" + role, role=role)
            self.client.force_authenticate(user)
            self.assertEqual(self.client.get("/api/analytics/imports/").status_code, 403)

    def test_test_overview_reports_signals_stock_and_scoped_history_without_live_access(self):
        from core.models.analytics import DiseaseSurveillanceSignal, StockAlert, StockRecommendationReview
        uploaded = self.upload()
        identifier = uploaded.data["id"]
        with patch("core.views.analytics.reported_overview", side_effect=AssertionError("Live GIS must not be read")), patch("core.views.analytics.medicine_analysis", side_effect=AssertionError("Live stock must not be read")):
            response = self.client.get(f"/api/analytics/outbreaks/?mode=overview&test_dataset_id={identifier}")
            self.assertEqual(response.status_code, 200, response.data)
            self.assertTrue(response.data["is_test"])
            self.assertEqual(len(response.data["monthly_history"]), 12)
            self.assertEqual(len(response.data["top_diseases"]), 3)
            self.assertGreater(response.data["reported_cases"], 0)
            self.assertGreater(response.data["summary"]["signals_for_review"], 0)
            self.assertGreater(response.data["summary"]["bhcs_with_low_stock"], 0)
            self.assertEqual(response.data["summary"]["pending_pharmacist_reviews"], 0)
            self.assertEqual(response.data["reported_cases"], sum(row["cases"] or 0 for row in response.data["monthly_history"]))
            scoped = self.client.get(f"/api/analytics/outbreaks/?mode=overview&test_dataset_id={identifier}&barangay=Cotta&disease_id=900001")
            self.assertEqual([row["disease"] for row in scoped.data["top_diseases"]], ["Dengue"])
            self.assertTrue(all(row["barangay"] == "Cotta" for row in scoped.data["stock"]))
            self.assertEqual(len(scoped.data["disease_options"]), 3)
        for model in (SystemNotification, DiseaseSurveillanceSignal, StockAlert, StockRecommendationReview):
            self.assertEqual(model.objects.count(), 0)
        fake_signal = response.data["signals"][0]["id"]
        self.assertEqual(self.client.post(f"/api/analytics/signals/{fake_signal}/review/", {"decision": "verified", "notes": "test"}).status_code, 404)

    def test_test_overview_keeps_zero_separate_from_missing_reports(self):
        uploaded = self.upload()
        batch = AnalyticsImportBatch.objects.get(pk=uploaded.data["id"])
        last = max(row["month"] for row in batch.records)
        missing = shift_month(date.fromisoformat(last), -1).isoformat()
        batch.records = [row for row in batch.records if row["month"] != missing]
        for row in batch.records:
            if row["month"] == last:
                row["cases"] = 0
        batch.save()
        response = self.client.get(f"/api/analytics/outbreaks/?mode=overview&test_dataset_id={batch.pk}")
        counts = {row["month"]: row["cases"] for row in response.data["monthly_history"]}
        self.assertEqual(counts[last], 0)
        self.assertIsNone(counts[missing])

    def test_seed_prepares_one_reusable_test_dataset_without_live_objects(self):
        from django.core.management import call_command
        from core.models.analytics import DiseaseSurveillanceSignal, StockAlert
        call_command("seed_analytics_test_data", stdout=io.StringIO())
        call_command("seed_analytics_test_data", stdout=io.StringIO())
        batch = AnalyticsImportBatch.objects.get()
        self.assertTrue(batch.is_test)
        self.assertEqual(len(batch.records), 216)
        self.assertEqual(len({row["disease_id"] for row in batch.records}), 3)
        self.assertEqual(SystemNotification.objects.count(), 0)
        self.assertEqual(DiseaseSurveillanceSignal.objects.count(), 0)
        self.assertEqual(StockAlert.objects.count(), 0)

    def test_verified_monthly_usage_drives_live_forecast_without_creating_patient_transactions(self):
        from core.models.facilities import Facility
        from core.models.medicines import Medicine, MedicineInventory, PatientMedicineDistribution
        from core.models.accounts import StaffProfile
        from core.analytics.stock_forecast import medicine_analysis
        facility = Facility.objects.create(name="North BHC", facility_type="bhc")
        nurse = User.objects.create_user(username="north_test", role=User.Role.BHC)
        StaffProfile.objects.create(user=nurse, facility=facility, barangay_designation="North")
        medicine = Medicine.objects.create(name="Medicine A", dosage="500 mg", medicine_type="Tablet", expiry_date=timezone.localdate() + timedelta(days=365))
        MedicineInventory.objects.create(facility=facility, medicine=medicine, quantity=100)
        today = timezone.localdate()
        start = shift_month(today, -24)
        records = []
        for index in range(24):
            month = shift_month(start, index)
            records.append(dict(month=month.isoformat(), disease_id=1, disease="Condition A", barangay="North", purok_fid=1,
                cases=10 + index, medicine="Medicine A", dosage="500 mg", form="Tablet", units_dispensed=50 + 5 * (10 + index),
                facility_id=facility.pk, stockout=False, paired_verified=True))
        AnalyticsImportBatch.objects.create(name="Verified source", is_test=False, source_reference="QA official report", status="applied", records=records, uploaded_by=self.cho)
        observations = {date.fromisoformat(row["month"]): row["cases"] for row in records}
        disease = {**monthly_forecast(observations, start, today, 3), "disease_id": 1, "disease": "Condition A", "barangay": "North", "source_verified": True}
        result = medicine_analysis(dict(start=start, end=today, horizon=3, barangay="North", category="", facility_id=None, variant=""), self.cho, [disease])
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["case_usage_forecast"]["coefficients"], {"intercept": 50, "cases": 5})
        self.assertEqual(result[0]["case_usage_forecast"]["status"], "ready")
        self.assertIsNotNone(result[0]["suggested_restock"])
        self.assertEqual(result[0]["import_sources"], ["QA official report"])
        self.assertEqual(PatientMedicineDistribution.objects.count(), 0)
        medicine.refresh_from_db()
        self.assertEqual(MedicineInventory.objects.get().quantity, 100)
