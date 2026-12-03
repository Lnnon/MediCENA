from datetime import date
from unittest.mock import MagicMock, patch

from django.test import SimpleTestCase, TestCase
from rest_framework.test import APIClient

from core.analytics.forecast_math import fit_time_series, least_squares
from core.models import Facility, StaffProfile, User


class RegressionFitTests(SimpleTestCase):
    def test_sparse_normal_equations_keep_the_least_squares_solution(self):
        rows = [[1.0, float(index), float(index % 3 == 1), float(index % 3 == 2)] for index in range(18)]
        expected = [2.0, 3.0, -1.5, .5]
        targets = [sum(a * b for a, b in zip(row, expected)) for row in rows]
        for actual, coefficient in zip(least_squares(rows, targets), expected):
            self.assertAlmostEqual(actual, coefficient, places=10)

    def test_reused_fits_do_not_reuse_mutations_or_ignore_new_observations(self):
        points = [{"month": f"2026-{month:02d}-01", "actual": month * 3.0} for month in (1, 2, 3)]
        coefficients = fit_time_series(points)
        self.assertEqual(coefficients, [3.0, 3.0])
        coefficients[0] = 999
        self.assertEqual(fit_time_series(points), [3.0, 3.0])
        points[-1]["actual"] = 12.0
        for actual, expected in zip(fit_time_series(points), [2.5, 4.5]):
            self.assertAlmostEqual(actual, expected, places=10)


class LightweightMonitoringTests(TestCase):
    def setUp(self):
        self.cho = User.objects.create_user(username="monitoring_cho", role=User.Role.CHO)
        self.bhc = User.objects.create_user(username="monitoring_bhc", role=User.Role.BHC)
        facility = Facility.objects.create(name="North BHC", facility_type="bhc")
        StaffProfile.objects.create(user=self.bhc, facility=facility, barangay_designation="North")
        self.client = APIClient()

    def preview(self, user):
        records = MagicMock()
        for method in ("filter", "exclude", "annotate", "values", "order_by"):
            getattr(records, method).return_value = records
        records.__iter__.return_value = iter([{"month": date(2026, 11, 1), "cases": 7}])
        self.client.force_authenticate(user)
        with patch("core.views.gis.DiseaseCase.objects.using", return_value=records), \
                patch("core.views.gis.build_forecast_analysis", side_effect=AssertionError("Dashboard must not forecast")):
            response = self.client.get("/api/analytics/outbreaks/", {"mode": "preview", "barangay": "South"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["monthly_history"], [{"month": "2026-11-01", "cases": 7}])
        self.assertNotIn("forecast_analysis", response.data)
        return response.data, records

    def test_city_preview_fetches_counts_without_building_forecasts(self):
        body, _records = self.preview(self.cho)
        self.assertFalse(body["scope"]["is_barangay_scoped"])

    def test_bhc_preview_cannot_be_widened_to_another_barangay(self):
        body, records = self.preview(self.bhc)
        self.assertEqual(body["scope"]["barangay"], "North")
        records.filter.assert_any_call(purok__barangay="North")

    def signal_queue(self, user):
        self.client.force_authenticate(user)
        with patch("core.views.analytics.reported_overview", side_effect=AssertionError("Queue must not scan case reports")), \
                patch("core.views.analytics.build_disease_series", side_effect=AssertionError("Queue must not forecast diseases")), \
                patch("core.views.analytics.medicine_analysis", side_effect=AssertionError("Queue must not forecast medicines")), \
                patch("core.views.analytics.signals_in_scope", return_value=[{"id": 1}]) as signals:
            response = self.client.get("/api/analytics/outbreaks/", {"mode": "overview", "section": "signals", "barangay": "South"})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["signals"], [{"id": 1}])
        self.assertNotIn("stock", response.data)
        return signals.call_args

    def test_cho_queue_only_loads_saved_signals_with_audit(self):
        call = self.signal_queue(self.cho)
        self.assertEqual(call.kwargs, {"published_only": False, "audit": True})

    def test_bhc_queue_only_loads_published_signals_for_its_own_area(self):
        call = self.signal_queue(self.bhc)
        self.assertEqual(call.args[0]["barangay"], "North")
        self.assertEqual(call.kwargs, {"published_only": True, "audit": False})

    def test_cho_summary_can_skip_unneeded_purok_details(self):
        self.client.force_authenticate(self.cho)
        with patch("core.views.analytics.reported_overview", return_value={"reported_cases": 7}) as reports, \
                patch("core.views.analytics.PurokBoundary.objects.using", return_value=MagicMock()):
            response = self.client.get("/api/analytics/outbreaks/", {"mode": "overview", "descriptive": "1", "detail": "barangay"})
        self.assertEqual(response.status_code, 200)
        self.assertFalse(reports.call_args.kwargs["include_puroks"])

    def test_bhc_summary_retains_purok_details_and_area_scope(self):
        self.client.force_authenticate(self.bhc)
        with patch("core.views.analytics.reported_overview", return_value={"reported_cases": 7}) as reports:
            response = self.client.get("/api/analytics/outbreaks/", {"mode": "overview", "descriptive": "1", "detail": "barangay", "barangay": "South"})
        self.assertEqual(response.status_code, 200)
        self.assertTrue(reports.call_args.kwargs["include_puroks"])
        self.assertEqual(reports.call_args.args[0]["barangay"], "North")
