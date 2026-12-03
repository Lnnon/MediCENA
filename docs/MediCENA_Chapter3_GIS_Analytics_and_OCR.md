# Chapter 3 System Development and Analytics Methods

## Introduction

This chapter describes how MediCENA collects and presents geographic disease reports, produces descriptive summaries, estimates future disease counts and medicine demand, and assists staff with account or patient registration. It is written against the current application code. The Health Map currently filters by disease, barangay, purok, and relative case-concentration level. A date-range filter is recommended for the proposed enhancement, but the current map API does not yet accept dates. The disease and medicine forecasting methods are implemented in the backend and use locally calculated Linear Regression; they do not call a third-party forecasting API. The current disease forecast is grouped by disease and barangay; it does not yet produce a separate forecast for each purok.

The chapter distinguishes current functions from proposed improvements so that the thesis does not describe planned work as completed work. The OCR feature is a supporting registration function. It may be included in the system description if it is part of the project scope, but it is separate from the geographic and predictive analytics methods.

## 3.1 System Overview

MediCENA uses a browser-based React frontend and a Django backend. The frontend sends authenticated requests to the system’s Django REST Framework API. The backend applies role and location restrictions, retrieves the applicable records, calculates summaries or forecasts, and returns structured JSON responses. Geographic boundaries and disease case reports are read through the GIS database connection. Polygon geometry is converted to GeoJSON for map display. OpenStreetMap supplies the base-map tiles; it does not supply MediCENA’s disease cases or barangay and purok boundaries.

The main information flow is:

1. Authorized personnel record or import disease reports and medicine-related records.
2. The backend checks access and filters, then groups the reports by disease, month, barangay, and purok for descriptive summaries.
3. For the Health Map, the backend joins case totals to stored purok polygons and returns GeoJSON; the browser renders the result over the map tiles.
4. The forecasting process fits a monthly model to eligible historical records. CHO personnel review surveillance signals and decide whether to verify and publish an advisory.

The map uses React Leaflet and Leaflet for interactive display [4]. The current base-map URL is the standard OpenStreetMap raster tile service. The interface includes visible OpenStreetMap contributor attribution. The service is intended for interactive map viewing and is subject to the OpenStreetMap Foundation tile usage policy [1].

## 3.2 Geographic Disease Monitoring

### 3.2.1 Data Used by the Health Map

The Health Map combines MediCENA disease reports with the system’s GIS reference data. Each case report is associated with a disease, a purok, a case date, and a reported case count. The corresponding purok record contains its barangay, purok name, identifier, and geographic boundary. Disease labels are obtained from the disease reference list.

| Data element | Current source | Use |
|---|---|---|
| Disease identifier and name | GIS `diseases` table | Disease filter and map label |
| Purok identifier, name, barangay, geometry | GIS `puroks` table | Geographic filter, polygon and map center |
| Case date and total reported cases | GIS `disease_cases` table | Disease case aggregation |
| Base-map imagery and roads | OpenStreetMap tile service | Geographic context only |

The counts shown on the map are aggregated reports. They do not identify an individual patient location. The map uses the centroid of each purok polygon for the small case marker and the polygon geometry for the geographic area.

### 3.2.2 Current Map Filters and Case Concentration

The current Health Map interface provides the following filters:

| Filter | Current behavior |
|---|---|
| Disease | Requests the selected disease’s case totals; “All Diseases” combines the qualifying disease reports. |
| Barangay | Narrows the visible puroks to the selected barangay. BHC accounts are restricted to their assigned barangay. |
| Purok | Narrows the visible map to one purok. |
| Case concentration level | Filters puroks into relative levels using the largest count in the selected map data. |

For a selected disease and area, the current map computes a relative concentration ratio for each purok:

**Relative concentration** = **cases in the purok** ÷ **largest case count among the displayed puroks**

The interface assigns “Low” at a ratio up to 0.20, “Moderate” up to 0.40, “Elevated” up to 0.60, “High” up to 0.80, and “Highest” above 0.80. A zero-case purok is labelled “No cases.” These are relative display categories, not medical severity levels, outbreak thresholds, or a public-health diagnosis. The level filter is useful for locating comparatively higher counts within the current map scope.

### 3.2.3 Recommended Date-Range Enhancement

The current GIS map endpoint aggregates matching case reports without a start-date or end-date condition. Therefore, the current map represents all eligible records returned by the GIS query; changing the dates in a separate page does not limit this map. To support time-based monitoring, the map endpoint and interface should be extended with `start_date` and `end_date` filters. The count for a disease, purok, and selected period would then be:

**C(d, p, t₀, t₁)** = Σ `total_cases` for records where disease = *d*, purok = *p*, and *t₀* ≤ `case_date` ≤ *t₁*.

After filtering by date, disease, barangay, and purok, the application should recalculate the relative concentration denominator using only the displayed period and geography. This allows a user to compare locations during a selected period without confusing historical totals with recent activity. The date filter is a proposed enhancement and should be marked as implemented only after both the UI and backend query have been updated.

## 3.3 Descriptive Disease Analytics

Descriptive analytics summarizes reports that have already been recorded. It does not estimate future counts. MediCENA groups GIS case reports by month, disease, barangay, and purok, then calculates totals, monthly history, and geographic or disease breakdowns. A report count is a sum of `total_cases`, not a count of unique patients.

The descriptive process applies the selected reporting period and available disease and location filters. The interface can request 6, 12, or 36 months of history. If the user does not provide a cutoff, the service defaults to the latest complete month. Missing months are represented as unavailable history rather than silently being treated as zero reports. This distinction is important because a blank month can mean that a report was not entered, rather than that no cases occurred.

**Descriptive case total** = Σ `total_cases` across all matching disease-case records in the selected period and area.

The descriptive output can support questions such as:

- Which diseases account for the most reported cases in the selected period?
- Which barangays or puroks have the largest accumulated counts?
- How have reported cases changed from month to month?
- Which geographic areas should CHO personnel review first?

These results describe recorded data. They should be interpreted alongside reporting completeness and the selected date range.

## 3.4 Predictive Disease Analytics

### 3.4.1 Monthly Linear Regression

The disease forecast is calculated by MediCENA’s Python backend using a locally implemented least-squares Linear Regression model. It is not sent to an external prediction API. The model input is a continuous sequence of complete monthly case counts for the selected disease and geographic scope. The model requires at least 12 recorded complete months for a trial forecast; 24 to 36 months are recommended for a more useful history. It can forecast one, two, or three months ahead. The current interface does not produce daily or weekly forecasts.

For the trend-only model, let *t* be the month index and *yₜ* the actual reported case count in month *t*. The model is:

**ŷₜ = β₀ + β₁t**

The least-squares slope and intercept are:

**β₁ = Σ[(t − t̄)(yₜ − ȳ)] ÷ Σ[(t − t̄)²]**

**β₀ = ȳ − β₁t̄**

When at least 30 consecutive complete months are available, the model adds month-of-year indicator variables to represent recurring seasonal differences. January is the reference month:

**ŷₜ = β₀ + β₁t + Σ (m = 2 to 12) γₘ I(monthₜ = m)**

The coefficients are fitted by least squares. Predicted case counts are constrained to zero or above because a negative case count is not meaningful. The implementation excludes partial months, reports with negative counts, series with missing months, and stale histories that do not reach the latest complete reporting month. It also withholds live disease forecasts until the CHO verifies the selected source series.

### 3.4.2 Forecast Evaluation

Before the model is used for a forecast, the backend evaluates its prior one-month-ahead estimates chronologically. It uses up to six held-out months. For each evaluation month, the model is fitted only to earlier observations. This avoids using future values to predict an earlier month.

The system reports Mean Absolute Error (MAE) and Root Mean Squared Error (RMSE):

**MAE** = (1/n) Σ |yᵢ − ŷᵢ|

**RMSE** = √[(1/n) Σ (yᵢ − ŷᵢ)²]

The reported MAE is compared with a simple baseline that uses the same month from the previous year when available, or the previous month when there is not yet a year of history. Error measures describe how well the model performed on the available historical holdout period; they do not guarantee future accuracy.

### 3.4.3 Interpreting a Forecast and Surveillance Signal

A predicted increase is an estimate for planning. It is not, by itself, a confirmed outbreak. MediCENA’s surveillance process can generate a signal for CHO review from recorded disease evidence. CHO personnel review the supporting period and source, then decide whether to verify, dismiss, or publish an advisory. After verification, the notification action targets active BHC staff and patient accounts associated with the affected barangay. The advisory text describes the result as a surveillance advisory, not as confirmation of an outbreak.

This human review step is necessary because the model uses reported data, which can be incomplete, delayed, or affected by changes in reporting and case detection. Public-health staff should apply the applicable local case definitions and response protocols before making operational or clinical decisions.

## 3.5 Medicine Demand and Stock Forecasting

Medicine forecasting uses dispensing and inventory records to support supply planning. It is available through the same internal backend service; the application does not call a third-party medicine forecasting API. The system uses monthly patient medicine distribution quantities as consumption observations. Applied official import records can replace the in-app monthly aggregate for the same facility, formulation, and month so that the same usage is not counted twice.

The baseline consumption series is fitted with the same monthly Linear Regression method used for disease counts. The stock calculation then combines the demand forecast with current usable inventory, reservations, confirmed incoming supply, expiry dates, and the configurable planning policy.

Let *Q* be the quantity dispensed during the observation window and *L* the number of observed days. The average daily usage and days of supply are:

**Average daily usage** = *Q* ÷ *L*

**Days of supply** = free usable stock ÷ average daily usage

The reorder point is calculated as:

**Reorder point** = ⌈(average daily usage × supplier lead-time days) + safety-stock units⌉

For the selected target-coverage window, the system sums forecast demand by day. It then accounts for stock reserved for patients, confirmed incoming supply, and inventory expected to expire before it can be used. The suggested restock quantity is:

**Suggested restock** = max(0, ⌈target-coverage demand + safety-stock units − net available stock⌉)

The calculation is made only when the selected forecast and stock cutoff support a current stock plan and the full configured coverage window can be evaluated. Unknown-expiry lots are excluded from usable stock. Unconfirmed and overdue transfers are not counted as future supply.

### Disease-Linked Medicine Demand

The current code does not automatically convert every disease forecast into medicine quantities using a manually entered disease–medicine factor. It can fit a case-to-medicine model only when verified monthly case and dispensing observations are available as matching imported periods. At least 18 matched months are required, the fitted case-to-unit slope must not be negative, and the chronological evaluation must contain at least three test observations.

The paired model is:

**ûₜ = α + βcₜ**

where *cₜ* is predicted disease cases and *ûₜ* is the estimated medicine units associated with those cases. The model is checked against historical dispensing using predicted, rather than future observed, case counts. If this model is not ready, the system uses the baseline consumption forecast and explains why the disease-linked estimate is unavailable. This prevents an unsupported dosage or demand multiplier from being presented as measured evidence.

Medicine output is a planning recommendation. A pharmacist or authorized CHO staff member should review it before a replenishment request is made. A forecast is not an automatic purchase order.

## 3.6 Internal API and External Services

The system’s analytics endpoints are internal APIs served by Django REST Framework under the `/api/` prefix [3]. The backend uses authentication and role-specific permission checks. CHO and BHC accounts can access disease monitoring; BHC data is scoped to the assigned barangay. The medicine forecast and planning endpoint is limited to an authorized CHO or CHO pharmacist account. CHO verification and advisory-publishing actions are restricted to CHO personnel. The following routes describe the current implementation.

| Method and endpoint | Purpose | Main parameters |
|---|---|---|
| `GET /api/diseases/` | Returns disease options for filters. | None |
| `GET /api/gis/puroks/?barangay=...` | Returns puroks for the selected or assigned barangay. | `barangay` |
| `GET /api/gis/purok-disease-map/` | Returns a GeoJSON FeatureCollection of purok boundaries and case totals. | `disease_id`, `barangay`, `purok_fid` |
| `GET /api/analytics/outbreaks/?mode=overview&descriptive=1` | Returns descriptive case totals, monthly history, and area/disease breakdowns. | `months` (6, 12, or 36), `end_date`, `disease_id`, `barangay`, `purok_fid` |
| `GET /api/analytics/outbreaks/?mode=forecast` | Returns disease forecasts, data readiness, coefficients, and evaluation metrics. | `start_date`, `end_date`, `horizon` (1–3), `disease_id`, `barangay` |
| `GET /api/analytics/medicine/` | Returns medicine consumption forecasts and stock planning values. | `start_date`, `end_date`, `horizon`, `barangay`, `facility_id`, `medicine_category`, `variant` |
| `POST /api/analytics/refresh/` | Refreshes eligible surveillance and stock signals. | Authenticated authorized planner |
| `POST /api/analytics/signals/{id}/review/` | Records a CHO decision and can publish an advisory after verification. | Decision, notes, optional advisory |

For example, the following request asks for a three-month disease forecast using records through 31 December 2025:

```text
GET /api/analytics/outbreaks/?mode=forecast&start_date=2023-01-01&end_date=2025-12-31&horizon=3&disease_id=1&barangay=Ibabang%20Iyam
```

The following request asks for the descriptive 12-month overview for the same disease and area:

```text
GET /api/analytics/outbreaks/?mode=overview&descriptive=1&months=12&end_date=2025-12-31&disease_id=1&barangay=Ibabang%20Iyam
```

These are examples; users should use actual disease identifiers and dates present in their deployment. The GIS map endpoint currently has no `start_date` or `end_date` parameter. Adding these parameters is part of the recommended Health Map filter enhancement, not a current endpoint feature. Descriptive analytics can filter by `purok_fid`. The forecast filter accepts and validates this parameter, but the current disease aggregation does not use it to form purok-level time series. Therefore, current disease forecasts are at disease-and-barangay level. Forecasting a distinct trend for each purok requires a separate aggregation and model series for each disease–purok pair.

The only identified external map service in this workflow is the OpenStreetMap tile service, which returns background map tiles. Disease aggregation, concentration labels, regression, medicine projections, access checks, and advisory workflow are handled within MediCENA. OpenStreetMap requires visible attribution and applies usage limits to its public tile service [1].

## 3.7 OCR-Assisted Registration

MediCENA includes Optical Character Recognition (OCR) for selected registration workflows. The browser loads Tesseract.js 6 and its English language data locally from the application’s static `/ocr` assets. It does not submit the image to an external OCR API. The application accepts JPG and PNG image files up to 8 MB and 24 megapixels, preprocesses the image, and attempts to read printed text. Patient registration can use the scanner to suggest selected identity and demographic fields. Staff registration can use it to suggest staff identity, ID number, office, or role details.

OCR output is presented as a suggestion. The user reviews and corrects the extracted fields before applying them to the form. OCR does not authenticate the person, confirm that an ID is genuine, or replace CHO verification of a staff account. In the staff sign-up workflow, the ID image is also submitted as supporting material for the account-verification process; this is separate from the in-browser text-recognition step. Tesseract.js provides the browser worker used for OCR [2].

OCR should be described in Chapter 3 if ID scanning is an implemented feature included in the system scope. It should be placed under supporting registration functions or technology implementation. It does not need to be included in the analytics or predictive-analytics methodology because it neither supplies the case time series nor calculates disease or medicine forecasts.

## 3.8 Data Quality, Access, and Limitations

The reliability of the displayed summaries and forecasts depends on complete and correctly classified source records. Disease reports require valid disease identifiers, dates, case counts, and geographic associations. Medicine planning requires reliable dispensing quantities, stock lot expiry data, reservations, and confirmed transfer dates. Missing months should be confirmed with reporting staff before being entered as zero.

The implementation applies user authentication and role-based permissions. BHC GIS and forecasting requests are restricted to the account’s assigned barangay. CHO planning and source verification actions are restricted to authorized accounts. Map locations are presented as barangay and purok aggregates; the Health Map does not show the home address of an individual case.

The following limitations should be stated in the thesis:

- A forecast cannot be generated reliably from fewer than 12 complete monthly observations; 24 to 36 months are recommended.
- Seasonal month effects are used only when at least 30 consecutive complete monthly observations are available.
- Disease forecasts are currently grouped by disease and barangay, not by individual purok.
- Missing or stale reports prevent the system from treating the affected series as a complete, current forecasting history.
- The current map does not yet filter GIS counts by date. Add date filtering before claiming period-specific map comparisons.
- Forecasts support review and planning. They do not certify an outbreak, prescribe treatment, or automatically authorize medicine procurement.
- Public OpenStreetMap tiles have best-effort availability and no service-level guarantee. A production deployment should monitor use and consider a suitable hosted or self-managed tile provider if usage exceeds the public service’s terms [1].
- OCR can misread unclear or unusual ID text. Staff must check extracted data against the submitted document.

## 3.9 Chapter Summary

MediCENA’s Health Map presents aggregated disease reports in their purok context, while descriptive analytics summarizes historical reports by time and area. Predictive disease and consumption estimates are calculated by a local monthly Linear Regression implementation and returned through the system’s own authenticated API. Forecast quality depends on complete verified histories and is assessed with chronological holdout errors. Medicine planning combines predicted demand with usable stock and supply coverage. CHO review remains required before a surveillance signal becomes a published health advisory. OCR supports data entry during registration and remains separate from the analytics methods.

## References

 [1] OpenStreetMap Foundation. (n.d.). *Tile usage policy*. https://operations.osmfoundation.org/policies/tiles/
 [2] Tesseract.js. (n.d.). *API documentation*. https://github.com/naptha/tesseract.js/blob/master/docs/api.md
 [3] Django REST Framework. (n.d.). *Authentication*. https://www.django-rest-framework.org/api-guide/authentication/
 [4] React Leaflet. (n.d.). *Map API*. https://react-leaflet.js.org/docs/api-map/
