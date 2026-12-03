from datetime import date
from unittest.mock import MagicMock, patch

from django.test import TestCase, override_settings
from rest_framework.exceptions import ValidationError
from rest_framework.test import APIClient

from core.analytics.forecast_math import shift_month
from core.analytics.forecast_service import build_disease_series, build_forecast_analysis, forecast_filters
from core.analytics.source_validation import first_complete_history_month, usage_batches
from core.models.accounts import User
from core.models.analytics import AnalyticsImportBatch, AnalyticsPlanningPolicy, AnalyticsVerificationScope, DiseaseSourceApproval, DiseaseSurveillanceSignal


class InternalValidationTests(TestCase):
    def setUp(self):
        self.cho = User.objects.create_user(username="source-reviewer", role=User.Role.CHO)
        self.rows = [{"disease_id": 1, "disease__disease_name": "Dengue", "purok__barangay": "North",
                      "month": shift_month(date(2026, 11, 1), -35 + i), "cases": 30 + i}
                     for i in range(36)]
        self.filters = {"start": self.rows[0]["month"], "end": date(2026, 11, 30), "horizon": 3,
                        "barangay": "North", "disease_id": 1}

    def series(self):
        records = MagicMock()
        for method in ("filter", "exclude", "annotate", "values", "order_by"):
            getattr(records, method).return_value = records
        records.count.return_value = 0
        records.iterator.side_effect = lambda **kwargs: iter(self.rows)
        with patch("core.analytics.forecast_service.DiseaseCase.objects.using", return_value=records):
            return build_disease_series(self.filters)[0][0]

    def approve_internal(self):
        item = self.series()
        return DiseaseSourceApproval.objects.create(disease_id=1, barangay="North", fingerprint=item["source_fingerprint"],
            verification_scope=AnalyticsVerificationScope.INTERNAL, source_reference="Generated history validated for private system use", reviewer=None,
            approved_observations=item["history"])

    @override_settings(DEBUG=True, ANALYTICS_INTERNAL_VALIDATION_ENABLED=True)
    def test_internal_validation_enables_estimates_without_claiming_cho_verification(self):
        approval = self.approve_internal()
        item = self.series()
        self.assertEqual(item["status"], "ready")
        self.assertEqual(len(item["forecasts"]), 3)
        self.assertTrue(item["source_validation_verified"])
        self.assertFalse(item["source_verified"])
        self.assertIsNone(approval.reviewer)
        self.assertEqual(first_complete_history_month("North", 1), self.rows[0]["month"].isoformat())
        self.assertIsNone(first_complete_history_month("South", 1))
        self.filters["start"] = self.rows[12]["month"]
        self.assertEqual(self.series()["status"], "ready")
        self.rows[-1]["cases"] += 1
        self.assertEqual(self.series()["forecasts"], [])

    @override_settings(DEBUG=False, ANALYTICS_INTERNAL_VALIDATION_ENABLED=True)
    def test_production_does_not_accept_internal_approval_as_official_source(self):
        self.approve_internal()
        self.assertEqual(self.series()["status"], "unverified_source")
        self.assertEqual(self.series()["forecasts"], [])

    @override_settings(DEBUG=False)
    def test_explicit_hosted_opt_in_enables_internal_forecasts_and_usage_without_official_verification(self):
        self.approve_internal()
        AnalyticsPlanningPolicy.objects.create(values={}, reason="Enable internal projections",
                                              allow_internal_validation_forecasts=True)
        item = self.series()
        self.assertEqual(item["status"], "ready")
        self.assertEqual(len(item["forecasts"]), 3)
        self.assertTrue(item["forecast_source_eligible"])
        self.assertFalse(item["source_verified"])
        self.assertEqual(item["verification_scope"], AnalyticsVerificationScope.INTERNAL)
        batch = AnalyticsImportBatch.objects.create(name="Internal usage", verification_scope=AnalyticsVerificationScope.INTERNAL,
            is_test=False, status="applied", records=[], source_reference="Internal", uploaded_by=self.cho)
        self.assertTrue(usage_batches().filter(pk=batch.pk).exists())
        self.rows[-1]["cases"] += 1
        self.assertEqual(self.series()["forecasts"], [])
        AnalyticsPlanningPolicy.objects.create(values={}, reason="Disable internal projections")
        self.assertFalse(usage_batches().filter(pk=batch.pk).exists())

    @override_settings(DEBUG=False)
    def test_internal_opt_in_does_not_accept_unreviewed_records(self):
        AnalyticsPlanningPolicy.objects.create(values={}, reason="Enable internal projections",
                                              allow_internal_validation_forecasts=True)
        self.assertEqual(self.series()["status"], "unverified_source")
        self.assertEqual(self.series()["forecasts"], [])

    def test_stock_policy_edits_preserve_the_explicit_internal_forecast_opt_in(self):
        original = AnalyticsPlanningPolicy.objects.create(values={}, reason="Enable internal projections",
                                                         allow_internal_validation_forecasts=True)
        client = APIClient()
        client.force_authenticate(self.cho)
        endpoint = "/api/analytics/planning-policy/"
        before = client.get(endpoint)
        self.assertTrue(before.data["allow_internal_validation_forecasts"])
        response = client.patch(endpoint, {**before.data["values"], "revision": original.pk,
                                          "reason": "Updated supplier lead time", "lead_time_days": 12}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(response.data["allow_internal_validation_forecasts"])
        self.assertEqual(response.data["values"]["lead_time_days"], 12)

    def test_five_year_history_is_supported_but_six_years_is_rejected(self):
        with patch("django.utils.timezone.localdate", return_value=date(2026, 12, 2)):
            params = {"start_date": "2021-12-02", "end_date": "2026-12-02"}
            self.assertEqual(forecast_filters(params, self.cho)["start"], date(2021, 12, 2))
            with self.assertRaises(ValidationError):
                forecast_filters({**params, "start_date": "2020-12-02"}, self.cho)

    @override_settings(DEBUG=True, ANALYTICS_INTERNAL_VALIDATION_ENABLED=True)
    def test_generated_usage_is_only_eligible_in_private_validation(self):
        for scope in AnalyticsVerificationScope.values:
            AnalyticsImportBatch.objects.create(name=scope, verification_scope=scope, is_test=False,
                status="applied", records=[], source_reference=scope, uploaded_by=self.cho)
        self.assertEqual(usage_batches().count(), 2)
        with override_settings(DEBUG=False):
            self.assertEqual(usage_batches().count(), 1)

    def test_generated_increase_cannot_send_an_official_advisory(self):
        AnalyticsPlanningPolicy.objects.create(values={}, reason="Enable internal projections",
                                              allow_internal_validation_forecasts=True)
        signal = DiseaseSurveillanceSignal.objects.create(disease_id=1, disease_name="Dengue", barangay="North",
            period=date(2026, 11, 1), status="verified", evidence={"internal_validation": True})
        client = APIClient()
        client.force_authenticate(self.cho)
        response = client.post(f"/api/analytics/signals/{signal.pk}/review/", {"decision": "notified", "notes": "Review"})
        self.assertEqual(response.status_code, 400)
        self.assertFalse(signal.decisions.exists())
        recipients = client.get(f"/api/analytics/signals/{signal.pk}/recipients/")
        self.assertEqual(recipients.status_code, 400)

    def test_purok_forecast_cannot_silently_return_the_whole_barangay(self):
        puroks = MagicMock()
        puroks.filter.return_value.values.return_value.first.return_value = {"barangay": "North"}
        with patch("core.analytics.forecast_service.PurokBoundary.objects.using", return_value=puroks), \
                patch("core.analytics.forecast_service.build_disease_series", side_effect=AssertionError("No misleading forecast")):
            with self.assertRaises(ValidationError) as raised:
                build_forecast_analysis({"purok_fid": "12", "barangay": "North"}, self.cho)
        self.assertIn("Forecasts summarize barangay cases", str(raised.exception))
