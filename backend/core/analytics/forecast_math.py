"""Least-squares forecasts and chronological evaluation; no synthetic observations."""
import calendar
import math
from datetime import date
from functools import lru_cache

MIN_MONTHS = 12
SEASONAL_MONTHS = 30  # 24 fitting months plus six chronological validation months.


def shift_month(day, offset):
    index = day.year * 12 + day.month - 1 + offset
    return date(index // 12, index % 12 + 1, 1)


def default_history_start(end):
    """36 complete months, keeping the partial current month outside model fitting."""
    offset = -35 if end.day == calendar.monthrange(end.year, end.month)[1] else -36
    return shift_month(end, offset)


def least_squares(rows, targets):
    """Solve the small, full-rank normal equations with partial pivoting."""
    size = len(rows[0])
    # Month indicators are mostly zero. Collect only contributing products while
    # retaining sum()'s floating-point accumulation and the same normal equations.
    products = [[[] for _ in range(size + 1)] for _ in range(size)]
    for row, target in zip(rows, targets):
        active = [(index, value) for index, value in enumerate(row) if value]
        for i, left in active:
            products[i][size].append(left * target)
            for j, right in active:
                products[i][j].append(left * right)
    matrix = [[sum(terms) for terms in row] for row in products]
    for column in range(size):
        pivot = max(range(column, size), key=lambda index: abs(matrix[index][column]))
        matrix[column], matrix[pivot] = matrix[pivot], matrix[column]
        divisor = matrix[column][column]
        if abs(divisor) < 1e-10:
            raise ValueError("The selected predictors do not have independent variation.")
        matrix[column] = [value / divisor for value in matrix[column]]
        for index in range(size):
            if index != column:
                factor = matrix[index][column]
                matrix[index] = [left - factor * right for left, right in zip(matrix[index], matrix[column])]
    return [row[-1] for row in matrix]


def features(index, month, seasonal):
    return [1.0, float(index)] + ([float(month == value) for value in range(2, 13)] if seasonal else [])


def fit_time_series(series, seasonal=False):
    points = tuple((row["month"], row["actual"]) for row in series)
    # Only numerical fits are reused. New observations change the key; source
    # verification, permissions and stock balances are still read on each request.
    return list(_fit_time_series(points, seasonal))


@lru_cache(maxsize=4096)
def _fit_time_series(points, seasonal):
    # The predictors are time and optional month indicators. Demeaning within
    # each month solves the identical least-squares model without repeatedly
    # eliminating a 13x13 matrix for every area and chronological holdout.
    groups = {}
    for index, (month, actual) in enumerate(points):
        key = date.fromisoformat(month).month if seasonal else 0
        groups.setdefault(key, []).append((float(index), actual))
    if not groups or seasonal and len(groups) != 12:
        raise ValueError("The selected predictors do not have independent variation.")
    means = {key: (math.fsum(t for t, _ in rows) / len(rows),
                   math.fsum(y for _, y in rows) / len(rows)) for key, rows in groups.items()}
    denominator = math.fsum((t - means[key][0]) ** 2 for key, rows in groups.items() for t, _ in rows)
    if denominator < 1e-10:
        raise ValueError("The selected predictors do not have independent variation.")
    slope = math.fsum((t - means[key][0]) * (y - means[key][1])
                      for key, rows in groups.items() for t, y in rows) / denominator
    intercepts = {key: mean_y - slope * mean_t for key, (mean_t, mean_y) in means.items()}
    intercept = intercepts[1 if seasonal else 0]
    return (intercept, slope, *(intercepts[month] - intercept for month in range(2, 13))) if seasonal else (intercept, slope)


def predict(coefficients, row):
    # Count/unit forecasts cannot be negative. Evaluate this same constraint in backtests.
    return max(0.0, sum(coefficient * value for coefficient, value in zip(coefficients, row)))


BASELINE_METHOD = "Same month last year; previous month when fewer than 12 preceding months exist"


def forecast_error_metrics(observations):
    """Compare forecasts and a baseline on the same chronological holdouts."""
    errors = [row["actual"] - row["predicted"] for row in observations]
    mae = sum(abs(value) for value in errors) / len(errors) if errors else None
    rmse = math.sqrt(sum(value * value for value in errors) / len(errors)) if errors else None
    comparable = bool(observations) and all(row.get("baseline") is not None for row in observations)
    baseline_mae = sum(abs(row["actual"] - row["baseline"]) for row in observations) / len(observations) if comparable else None
    reduction = None
    if mae is None:
        reason = "No chronological test observations are available for this selection."
    elif baseline_mae is None:
        reason = "A baseline forecast is required for every evaluated observation."
    elif baseline_mae == 0:
        reason = "MAE reduction is undefined because the baseline MAE is zero."
    else:
        # Use unrounded errors, preserve negative improvements, and never divide by zero.
        reduction = round((baseline_mae - mae) / baseline_mae * 100, 4)
        reason = ""
    return {
        "test_months": len(observations),
        "mae": round(mae, 4) if mae is not None else None,
        "rmse": round(rmse, 4) if rmse is not None else None,
        "baseline_mae": round(baseline_mae, 4) if baseline_mae is not None else None,
        "baseline_method": BASELINE_METHOD,
        "beats_baseline": mae < baseline_mae if mae is not None and baseline_mae is not None else None,
        "mae_reduction_percent": reduction,
        "mae_reduction_reason": reason,
        "observations": observations,
    }


def monthly_forecast(observations, start, end, horizon=3):
    start = start.replace(day=1) if start.day == 1 else shift_month(start, 1)
    end_month = end.replace(day=1)
    if end.day != calendar.monthrange(end.year, end.month)[1]:
        end_month = shift_month(end_month, -1)
    cleaned = {day.replace(day=1): float(value) for day, value in observations.items()
               if day >= start and day.replace(day=1) <= end_month and isinstance(value, (int, float))
               and not isinstance(value, bool) and math.isfinite(value) and value >= 0}
    history, cursor = [], start
    while cursor <= end_month:
        history.append({"month": cursor.isoformat(), "actual": cleaned.get(cursor)})
        cursor = shift_month(cursor, 1)
    known = [index for index, row in enumerate(history) if row["actual"] is not None]
    series = history[known[0]:known[-1] + 1] if known else []
    status, reason = "ready", "Least-squares Linear Regression fitted to recorded monthly observations."
    if len(known) < MIN_MONTHS:
        status, reason = "insufficient_data", "At least 12 recorded complete months are required for a trial forecast; aim for 24–36 months."
    elif any(row["actual"] is None for row in series):
        status, reason = "missing_periods", "Missing months require verified reports, including explicit zero reports."
    elif series[-1]["month"] != end_month.isoformat():
        status, reason = "stale_data", "The latest complete month has no recorded report; current forecasts are withheld."
    complete = bool(series) and all(row["actual"] is not None for row in series)
    seasonal = complete and len(series) >= SEASONAL_MONTHS
    method = "Linear Regression (trend + month effects)" if seasonal else "Linear Regression (trend)"
    names = ["intercept", "time_index"] + ([f"month_{month:02}" for month in range(2, 13)] if seasonal else [])
    evaluation, coefficients = [], []
    if complete and len(series) >= MIN_MONTHS:
        # Fix model structure before evaluation. Each prediction sees only preceding records.
        first = max(24 if seasonal else 9, len(series) - 6)
        for index in range(first, len(series)):
            fitted = fit_time_series(series[:index], seasonal)
            month = date.fromisoformat(series[index]["month"]).month
            estimate = predict(fitted, features(index, month, seasonal))
            baseline = series[index - 12]["actual"] if index >= 12 else series[index - 1]["actual"]
            evaluation.append({"month": series[index]["month"], "actual": series[index]["actual"],
                               "predicted": round(estimate, 4), "baseline": baseline})
        coefficients = fit_time_series(series, seasonal)
    predictions = []
    if status == "ready":
        for step in range(1, horizon + 1):
            month = shift_month(end_month, step)
            estimate = predict(coefficients, features(len(series) + step - 1, month.month, seasonal))
            predictions.append({"month": month.isoformat(), "predicted": round(estimate, 4)})
    latest = series[-1]["actual"] if series else None
    trend = None if not predictions else "increasing" if predictions[0]["predicted"] > latest else "decreasing" if predictions[0]["predicted"] < latest else "stable"
    return {"status": status, "reason": reason, "history": history, "forecasts": predictions, "trend": trend,
            "method": method, "minimum_months": MIN_MONTHS, "recommended_months": 36,
            "seasonal": seasonal, "seasonal_minimum_months": SEASONAL_MONTHS,
            "coefficients": {name: round(value, 8) for name, value in zip(names, coefficients)},
            "formula": "estimate = intercept + time_index × t" + (" + selected month effect (January reference)" if seasonal else ""),
            "time_origin": series[0]["month"] if series else None,
            "output_constraint": "Negative forecasts are set to zero; the same rule is used during evaluation.",
            "observed_months": len(known), "last_observed_month": series[-1]["month"] if series else None,
            "forecast_origin": end_month.isoformat(), "horizon_months": horizon,
            "data_readiness": "pilot" if len(known) < 24 else "historical_series",
            "evaluation": {"method": "Rolling-origin one-month-ahead backtest; up to six held-out months",
                           **forecast_error_metrics(evaluation)}}
