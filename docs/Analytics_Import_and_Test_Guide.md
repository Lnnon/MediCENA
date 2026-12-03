# MediCENA analytics: import and test guide

Implemented locally on 19 November 2026. No production deployment or Git push is part of this change.

## Try the complete forecast calculation

1. Sign in as CHO and open Monitoring → Outbreak Analytics. CSV import and dataset selection are managed on this page.
2. Select **TEST · Dummy analytics test (36 months)** in Data source, or click **Load sample test** to create a fresh example. This imports 36 months for three conditions and two example BHC service areas into a separate test dataset. The sample has a recurring November increase, January elevation, a recent rise for signal screening, and low/adequate stock examples. Explore the historical chart, disease ranking, read-only signal evidence and medicine supply tabs.
3. Click **Explore Forecasts**, then choose **Disease cases**. The same dataset and area filters carry over. Review actual monthly counts, the next-month estimate, seasonal pattern, and the forecast graph. **Manage data in Outbreak Analytics** returns to the import/source controls. The selected source is also retained through report-history drilldowns and navigation between these pages.
4. Choose **Medicine demand**. The example fits its own relationship between case counts and recorded sample medicine usage. This is a predictive association, not a treatment or dose recommendation.
5. Choose **Stock planning**. Compare the sample stock snapshot with demand over the configured stock coverage and safety stock. The result is a suggested replenishment quantity.
6. Expand **Recorded values, method and forecast accuracy** to see coefficients, the formula, chronological MAE/RMSE, and available comparison-baseline errors.
7. Switch **Data source** back to **Live GIS and dispensing records**. Imported test records cannot enter operational GIS, alerts, notifications, stock adjustments or orders. Test datasets remain available in the source dropdown after reload.

The sample is also saved as `test-data/medicena_analytics_test.csv`. It contains 216 monthly rows: 36 months × three conditions × two service areas. Medicine usage is attached to the Dengue example; other conditions are report-only examples. Its `dataset_kind=test` marker cannot be imported as verified live reports. Downloading a fresh example in the application updates the calendar window and sample stock date. `python manage.py seed_analytics_test_data` refreshes only the named isolated sample batch.

Click **Expand graph** above a graph in Outbreak Analytics, Predictive Analytics or Disease Report History for a larger view. Inspect a point by hovering, clicking or using arrow keys. Zoom in/out, enable **Show values**, and filter the monthly table to historical or forecast months. Close with the X, Close button or Escape. These controls use the displayed series and do not alter data or filters.

## Import actual records later

Open **Import CSV**, download the blank template, and select the verified live destination only after CHO verification. A source reference and explicit confirmation are required. UTF-8 CSV, at most 2 MB and 5,000 rows.

Required columns: `dataset_kind,month,disease_id,disease,barangay,purok_fid,cases`.

- `dataset_kind`: `verified` for actual CHO reports; `test` for isolated synthetic tests.
- `month`: `YYYY-MM`. Use complete past months. Zero is a recorded zero; omit no-report periods rather than inventing zeros.
- Disease/purok IDs and names must match the GIS catalog. A live import inserts new monthly case reports only and rejects any selected disease/purok/month that already has observations. An error rolls back the entire GIS insert.
- Optional medicine columns: `medicine,dosage,form,units_dispensed,usable_stock,stock_as_of,stockout,facility_id`.
- Medicine usage must be a monthly total per existing BHC and catalog formulation; duplicate usage rows are rejected. `stockout` is explicitly `0` or `1`. Stockout histories withhold demand estimates pending review.
- Official imported monthly usage replaces overlapping in-app usage totals for forecasting; it is never added a second time. It creates no patient dispensing transactions. Sample stock columns are used only in the test workspace; live stock always comes from the inventory ledger.
- For a case-to-medicine model, confirm that the paired totals cover the same BHC service population and reporting periods. The imported case totals must also match the verified GIS disease series. An aggregate association does not establish a causal treatment relationship.
- All uploads retain an audit record with source reference, CHO uploader, rows and import status. Importing live reports does not automatically approve a disease-source series. CHO must verify the selected source series before live disease forecasts are released.

## Implemented calculations

Disease and independent usage forecasts fit `estimate = a + b × t` using least squares, where `t=0` is the first recorded month. At least 12 complete recorded months are required for a trial. Target 24–36 months; data quantity alone does not prove accuracy.

At 30 or more consecutive months, the model adds calendar-month indicators (January is the reference), with at least 24 preceding observations in each of six chronological evaluation folds. Shorter series use a trend-only model. Seasonal predictors remain Linear Regression.

Evaluation uses up to six one-month-ahead chronological holdouts, fitting only preceding observations. It reports MAE and RMSE and a comparison baseline. Negative count/unit forecasts are constrained to zero during both fitting-pipeline evaluation and prediction. Missing, stale, partial, non-finite and negative input values do not become fabricated observations. The default window covers 36 complete months; the user forecast horizon is 1–3 months.

The optional paired medicine model fits `units = c + d × cases`, with at least 18 comparable periods and an available disease forecast. Its chronological evaluation uses **predicted cases**, rather than actual future cases, to test the full chain. Constant case counts, a negative fitted association, inadequate pairs, unverified sources and stockouts prevent this model from supplying a demand estimate. An independently labelled usage forecast can still be available where its own data qualify. Manual per-case factors are not added to live forecasts.

The inventory projection uses forecast demand during target coverage, usable unreserved stock, dated confirmed incoming transfers, unused expiry and approved safety stock. Suggested restock is a nonnegative integer. It does not change inventory automatically. The pharmacist reviews operational replenishment recommendations.

## GIS and advisories

The map uses OpenStreetMap with visible attribution. The temporary basemap choices and analytics layer controls are removed; disease, barangay/purok and relative concentration filters remain. Explicitly labelled legacy demo conditions are excluded from operational queries. Their 12,048 case rows and four catalog conditions were archived before removal from the local GIS. Other legacy rows were preserved and still require source verification.

Observed increases remain signals for CHO review, rather than automatic confirmed outbreaks. The existing workflow is review → verify → prepare advisory → notify the affected BHC. Test datasets cannot generate or send these operational notices. This release estimates case counts; it does not produce a validated outbreak probability.

## References

- [Time series regression models](https://otexts.com/fpp3/regression.html): least squares, trend, month indicators and association limitations.
- [Time series cross-validation](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation): evaluation using observations unavailable during fitting.
- [OpenStreetMap tile policy](https://operations.osmfoundation.org/policies/tiles/): tile endpoint and visible attribution.
