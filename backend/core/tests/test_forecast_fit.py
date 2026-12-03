from datetime import date

from django.test import SimpleTestCase

from core.analytics.forecast_math import features, fit_time_series, least_squares, predict, shift_month


class TimeSeriesFitTests(SimpleTestCase):
    def test_fast_fit_matches_general_least_squares_across_origins_and_holdouts(self):
        for start in (date(2023, 1, 1), date(2023, 7, 1), date(2023, 12, 1)):
            series = [{"month": shift_month(start, i).isoformat(),
                       "actual": 20 + i * .7 + (i % 12) * 2 + ((i * 17) % 11)} for i in range(60)]
            for seasonal in (False, True):
                for length in (24, 30, 36, 59, 60):
                    with self.subTest(start=start, seasonal=seasonal, length=length):
                        subset = series[:length]
                        rows = [features(i, date.fromisoformat(row["month"]).month, seasonal)
                                for i, row in enumerate(subset)]
                        expected = least_squares(rows, [row["actual"] for row in subset])
                        actual = fit_time_series(subset, seasonal)
                        for first, second in zip(actual, expected):
                            self.assertAlmostEqual(first, second, places=8)
                        for ahead in (0, 1, 2):
                            month = shift_month(start, length + ahead)
                            future = features(length + ahead, month.month, seasonal)
                            self.assertAlmostEqual(predict(actual, future), predict(expected, future), places=8)

    def test_flat_zero_and_decreasing_counts_retain_the_same_model_and_zero_clamp(self):
        for values in ([0] * 36, [9] * 36, [60 - i * 2 for i in range(24)]):
            series = [{"month": shift_month(date(2024, 1, 1), i).isoformat(), "actual": value}
                      for i, value in enumerate(values)]
            for seasonal in (False, True):
                rows = [features(i, date.fromisoformat(row["month"]).month, seasonal) for i, row in enumerate(series)]
                expected = least_squares(rows, values)
                actual = fit_time_series(series, seasonal)
                future = features(60, 1, seasonal)
                self.assertAlmostEqual(predict(actual, future), predict(expected, future), places=8)

    def test_unidentifiable_predictors_are_rejected(self):
        for series, seasonal in (([], False), ([{"month": "2026-01-01", "actual": 1}], False),
                                 ([{"month": "2026-01-01", "actual": 1}], True)):
            with self.assertRaises(ValueError):
                fit_time_series(series, seasonal)
