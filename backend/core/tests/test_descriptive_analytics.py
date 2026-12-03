from datetime import date
from unittest.mock import MagicMock, patch

from django.db.utils import ConnectionDoesNotExist
from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from core.models.analytics import AnalyticsImportBatch
from core.analytics.descriptive_analytics import summarize_case_reports
from core.models.facilities import Facility
from core.models.accounts import StaffProfile, User


class RecordedSummaryTests(SimpleTestCase):
    def test_every_breakdown_reconciles_and_missing_is_not_zero(self):
        report = summarize_case_reports([
            (date(2026, 8, 1), 1, "Dengue", "North", 10),
            (date(2026, 10, 1), 1, "Dengue", "North", 0),
            (date(2026, 8, 1), 2, "Diarrhea", "South", 5),
        ], date(2026, 8, 1), date(2026, 10, 31))
        self.assertEqual(report["reported_cases"], 15)
        self.assertEqual([row["cases"] for row in report["monthly_history"]], [15, None, 0])
        for key in ("top_diseases", "barangay_breakdown", "disease_barangay_breakdown"):
            self.assertEqual(sum(row["cases"] for row in report[key]), 15)
        self.assertEqual([row["latest_cases"] for row in report["disease_barangay_breakdown"]], [0, None])

    def test_empty_zero_and_unavailable_sources_are_distinct(self):
        start, end = date(2026, 10, 1), date(2026, 10, 31)
        rows = [(start, 1, "Dengue", "North", 0)]
        self.assertIsNone(summarize_case_reports([], start, end)["reported_cases"])
        self.assertEqual(summarize_case_reports(rows, start, end)["reported_cases"], 0)
        unavailable = summarize_case_reports(rows, start, end, available=False)
        self.assertFalse(unavailable["gis_available"])
        self.assertIsNone(unavailable["reported_cases"])
        self.assertEqual(unavailable["barangay_breakdown"], [])


class DescriptiveApiTests(TestCase):
    def setUp(self):
        self.cho = User.objects.create_user(username="descriptive_cho", role=User.Role.CHO)
        self.client = APIClient()
        self.client.force_authenticate(self.cho)
        rows = []
        for month in ("2026-09-01", "2026-10-01"):
            for disease_id, disease, area, fid, cases in [(1, "Dengue", "North", 1, 12), (1, "Dengue", "South", 2, 8), (2, "Diarrhea", "North", 1, 5)]:
                rows.append({"month": month, "disease_id": disease_id, "disease": disease, "barangay": area, "purok_fid": fid, "cases": cases})
        rows.append(dict(rows[0], medicine="Another medicine row with the same case count"))
        self.batch = AnalyticsImportBatch.objects.create(name="Descriptive fixture", is_test=True, records=rows, uploaded_by=self.cho)

    def report(self, **params):
        with patch("django.utils.timezone.localdate", return_value=date(2026, 11, 19)):
            return self.client.get("/api/analytics/outbreaks/", {"mode": "overview", "descriptive": "1", **params})

    def test_test_reports_do_not_forecast_or_touch_live_sources(self):
        with patch("core.views.analytics_imports.test_analysis", side_effect=AssertionError("No forecast needed")), patch("core.views.analytics.reported_overview", side_effect=AssertionError("No live read")):
            response = self.report(test_dataset_id=self.batch.pk, months=6)
        self.assertEqual(response.status_code, 200, response.data)
        report = response.data
        self.assertEqual(report["reported_cases"], 50)
        self.assertEqual(len(report["monthly_history"]), 6)
        self.assertNotIn("stock", report)
        self.assertNotIn("disease_forecast", report)
        self.assertEqual(sum(row["cases"] for row in report["disease_barangay_breakdown"]), 50)
        scoped = self.report(test_dataset_id=self.batch.pk, months=36, disease_id=1, barangay="South")
        self.assertEqual(scoped.data["reported_cases"], 16)
        self.assertEqual(len(scoped.data["monthly_history"]), 36)
        self.assertEqual(scoped.data["barangay_breakdown"], [{"barangay": "South", "cases": 16}])
        self.assertEqual(len(scoped.data["disease_options"]), 2)

    def test_live_report_uses_calendar_months_and_skips_operational_planning(self):
        with patch("core.views.analytics.reported_overview", return_value={"reported_cases": None}) as recorded, patch("core.views.analytics.medicine_analysis", side_effect=AssertionError("No stock planning")), patch("core.views.analytics.build_disease_series", side_effect=AssertionError("No forecasts")), patch("core.views.analytics.PurokBoundary.objects.using", side_effect=ConnectionDoesNotExist):
            response = self.report(months=6, end_date="2026-10-15")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(recorded.call_args.args[0]["start"], date(2026, 5, 1))
        self.assertEqual(recorded.call_args.args[0]["end"], date(2026, 10, 15))

    def test_bhc_scope_cannot_be_widened_and_test_imports_remain_cho_only(self):
        facility = Facility.objects.create(name="North BHC", facility_type="bhc")
        nurse = User.objects.create_user(username="descriptive_bhc", role=User.Role.BHC)
        StaffProfile.objects.create(user=nurse, facility=facility, barangay_designation="North")
        self.client.force_authenticate(nurse)
        with patch("core.views.analytics.reported_overview", return_value={"reported_cases": None}) as recorded:
            response = self.report(barangay="South")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(recorded.call_args.args[0]["barangay"], "North")
        self.assertEqual(response.data["barangays"], ["North"])
        self.assertEqual(self.report(test_dataset_id=self.batch.pk).status_code, 403)

    def test_invalid_period_and_future_cutoff_are_rejected(self):
        for months in ("bad", 0, 37):
            self.assertEqual(self.report(months=months).status_code, 400)
        self.assertEqual(self.report(end_date="2026-12-01").status_code, 400)

    def test_five_year_purok_history_preserves_scope_without_running_forecasts(self):
        facility = Facility.objects.create(name="North BHC", facility_type="bhc")
        nurse = User.objects.create_user(username="history_nurse", role=User.Role.BHC)
        StaffProfile.objects.create(user=nurse, facility=facility, barangay_designation="North")
        self.client.force_authenticate(nurse)
        puroks = MagicMock()
        puroks.filter.return_value.values.return_value.first.return_value = {"barangay": "North"}
        with patch("core.analytics.forecast_service.PurokBoundary.objects.using", return_value=puroks), \
                patch("core.views.analytics.reported_overview", return_value={"reported_cases": 25}) as recorded, \
                patch("core.views.analytics.medicine_analysis", side_effect=AssertionError("History must not plan stock")), \
                patch("core.views.analytics.build_disease_series", side_effect=AssertionError("History must not forecast")):
            response = self.report(months=60, purok_fid=12, barangay="South", end_date="2026-11-19")
        self.assertEqual(response.status_code, 200, response.data)
        filters = recorded.call_args.args[0]
        self.assertEqual(filters["start"], date(2021, 12, 1))
        self.assertEqual(filters["end"], date(2026, 11, 19))
        self.assertEqual(filters["barangay"], "North")
        self.assertEqual(filters["purok_fid"], 12)
