# MediCENA Analytics Formulas and Computations

Current implementation reference and worked examples

Prepared 20 November 2026 for the MediCENA project and thesis presentation.

This document explains how the current system computes descriptive reports, observed disease signals, disease forecasts, medicine forecasts, GIS clusters and replenishment suggestions. The formulas were checked against the local source code after the backend refactor. The examples are simulated arithmetic examples, not actual CHO reports or evidence of model accuracy.

The main distinction is simple: descriptive analytics summarizes recorded cases; screening flags an observed increase; regression estimates future quantities; stock planning compares expected demand with usable supply. A forecast or a screening flag does not automatically establish a confirmed outbreak. CHO review is a separate step. [R1]

## How the computations connect

| Stage | Main input | Computation | Output |
| --- | --- | --- | --- |
| Descriptive analytics | Stored disease cases and locations | Sum and group reports | Totals, shares and monthly changes |
| Disease screening | Latest month and six preceding months | Compare actual cases with baseline | Unusual increase for CHO review |
| Disease prediction | Complete monthly disease history | Least squares Linear Regression | Expected cases for future months |
| Medicine prediction | Dispensing history or verified case and usage pairs | Consumption or case to usage regression | Expected medicine units |
| Stock planning | Forecast, lots, reservations and arrivals | Daily demand and inventory balance | Suggested restock for pharmacist review |

## Symbols used throughout

| Symbol | Meaning |
| --- | --- |
| C or y | Recorded disease cases in one month and defined area |
| t | Successive time index starting at zero |
| B | Historical baseline mean |
| M or U | Medicine units dispensed or predicted |
| A and R | Usable stock and reserved stock |
| S and T | Safety stock units and target coverage days |
| I and E | Confirmed arrivals and stock expiring unused within a window |
| Hat above a value | An estimate or forecast, not an observed count |

Sections 1 to 10 explain the principal calculations. Sections 11 and 12 document GIS and legacy dashboard rules. The final sections explain review, limitations and implementation references.

<!-- PAGE -->

## 1 Descriptive outbreak analytics

**Question answered:** Ano ang nai-report na cases, saan sila na-record, at paano nagbago ang bilang?

The reporting scope selects disease, barangay and reporting dates. The current descriptive page offers 6, 12 or 36 reporting months. The system adds stored `total_cases`; it does not count each database row as one patient.

### Recorded case totals

$$ N = \sum_{r \in S}{c_r} $$

Here, S is the set of records inside the applied scope and c is the case count in each record. Grouping the same sum by disease gives disease totals; grouping by barangay gives location totals; grouping by reporting month gives the trend chart.

$$ N_{d,b,m} = \sum_{r \in S_{d,b,m}}{c_r} $$

### Share and monthly change

$$ \mathrm{Share}_g = \frac{N_g}{N} \times 100 $$

$$ \Delta C_m = C_m-C_{m-1} $$

$$ \mathrm{MonthlyChange}_m = \frac{C_m-C_{m-1}}{C_{m-1}} \times 100 $$

The percentage change is defined only when the previous count is positive and both months are reported. If the previous month is zero, the UI shows the absolute increase instead of dividing by zero. Partial latest months do not receive a full-month percentage comparison.

### Worked example

| Recorded group | Cases | Share of 60 cases |
| --- | --- | --- |
| Dengue in Barangay A | 30 | 50 percent |
| Dengue in Barangay B | 20 | 33.33 percent |
| Influenza like illness in Barangay A | 10 | 16.67 percent |
| Total | 60 | 100 percent |

If the preceding month has 40 cases and the latest complete month has 60, the change is 20 cases and the percentage increase is 50 percent. The highest count is a concentration of reported cases, not automatically the highest population-adjusted disease rate.

**Other UI calculations:** the leading disease is the first sorted disease. Represented barangay groups are counted, including explicit zero groups. Bar width is group cases divided by the largest displayed count, multiplied by 100; it is not the share of all cases.

**Missing data rule:** an absent report is unknown; an explicit zero remains zero. No report groups means an unavailable total, not an invented zero. The implementation locations are listed in Section 14.

<!-- PAGE -->

## 2 Observed disease surveillance signals

**Question answered:** Mas mataas ba ang latest recorded month kumpara sa recent local baseline?

The current screening rule uses the latest complete reporting month and the six immediately preceding recorded months for the same disease and barangay. It is an observed-data screening rule, separate from Linear Regression.

$$ B_t = \frac{\sum_{i=1}^{6}{C_{t-i}}}{6} $$

$$ \Delta_t = C_t-B_t $$

$$ P_t = \frac{C_t-B_t}{B_t}\times100 \quad (B_t>0) $$

With the source-code defaults, the system flags an unusual increase only when both conditions hold:

$$ \Delta_t \ge 5 \quad \mathrm{AND} \quad P_t \ge 50 $$

The exact implementation uses the configured minimum increase and minimum percentage. If the baseline is zero, percentage change is unavailable and the minimum absolute increase alone is tested. If any of the six baseline months or the latest month is missing, screening returns no evidence rather than treating the missing value as zero.

### Worked example

| Reporting period | Recorded cases |
| --- | --- |
| July to December 2025 | 12, 10, 14, 16, 18, 20 |
| January 2026 | 30 |

$$ B = \frac{12+10+14+16+18+20}{6}=15 $$

$$ \Delta =30-15=15 \qquad P=\frac{15}{15}\times100=100\% $$

Result: unusual increase, because 15 is at least 5 and 100 percent is at least 50 percent. This is a CHO review signal, not an automatic confirmed-outbreak declaration.

| Edge case | Result under the defaults |
| --- | --- |
| Baseline 25 and latest 30 | Increase 5, but only 20 percent, so no unusual flag |
| Baseline 0 and latest 5 | Percentage unavailable; absolute increase 5 can flag review |
| One baseline month missing | Screening unavailable |

This calculation needs seven complete monthly observations. Disease forecasting has a separate minimum of twelve complete recorded months. Source verification is carried as evidence; screening itself can flag unverified records for CHO review.

The 5-case and 50-percent defaults are application parameters, not a statement of official disease-specific outbreak thresholds. An excess count must be interpreted with case definitions, reporting changes and investigation findings. [R1]

Source: `surveillance_service.screening_evidence` and `mediflow/settings.py`.

<!-- PAGE -->

## 3 Linear Regression for disease prediction

**Question answered:** Ilang reported cases ang maaaring ma-record sa susunod na buwan kung magpapatuloy ang pattern sa available history?

For a trend-only model, the system fits an intercept and slope to complete monthly observations. Time is a sequential index, not the numeric calendar month. The first retained observation has t equal to 0, followed by 1, 2 and so on. [R2]

$$ \hat{C}_t=a+bt $$

$$ b=\frac{n\sum_{i=1}^{n}{t_i C_i}-(\sum_{i=1}^{n}{t_i})(\sum_{i=1}^{n}{C_i})}{n\sum_{i=1}^{n}{t_i^2}-(\sum_{i=1}^{n}{t_i})^2} $$

$$ a=\bar{C}-b\bar{t} $$

Here, n is the number of observations, a is the fitted intercept and b is the fitted change in cases per time step. The coefficients are learned from the selected records; they are not manually assigned.

### Least squares objective

$$ \mathrm{SSE}=\sum_{i=1}^{n}{(C_i-\hat{C}_i)^2} $$

The fitted parameters minimize this sum of squared errors. The actual implementation solves the normal equations with Gaussian elimination and partial pivoting. The matrix expression below is the equivalent full-rank mathematical form, not a claim that the code explicitly calculates a matrix inverse. [R2]

$$ \hat{\beta}=(X^{\mathsf T}X)^{-1}X^{\mathsf T}y $$

### Forecasting a future month

With n observations indexed from 0 through n minus 1, the first future month uses t equal to n. A horizon of h months uses indices n through n plus h minus 1.

$$ \hat{C}_{n+k-1}=\max(0,a+b(n+k-1)),\quad k=1,2,\ldots,h $$

The maximum with zero is implemented because case counts cannot be negative. This same constraint is used in backtesting. Forecast outputs are rounded to four decimal places; the model does not always round a forecast to a whole case internally.

**Example interpretation:** b equal to 2 means the fitted trend rises by 2 reported cases per month. It does not mean a 2-percent increase, and it does not establish that time causes disease.

Source: `core/analytics/forecast_math.py`, especially `least_squares`, `fit_time_series`, `predict` and `monthly_forecast`.

<!-- PAGE -->

## 4 Worked disease forecast

This simulated example uses 18 complete months from July 2024 through December 2025 for one disease and barangay. The reporting cutoff is 31 December 2025. It is intentionally simple so the arithmetic can be checked by hand.

| Month | Time index t | Cases C | t squared | t times C |
| --- | --- | --- | --- | --- |
| Jul 2024 | 0 | 10 | 0 | 0 |
| Aug 2024 | 1 | 12 | 1 | 12 |
| Sep 2024 | 2 | 14 | 4 | 28 |
| Oct 2024 | 3 | 16 | 9 | 48 |
| Nov 2024 | 4 | 18 | 16 | 72 |
| Dec 2024 | 5 | 20 | 25 | 100 |
| Jan 2025 | 6 | 22 | 36 | 132 |
| Feb 2025 | 7 | 24 | 49 | 168 |
| Mar 2025 | 8 | 26 | 64 | 208 |
| Apr 2025 | 9 | 28 | 81 | 252 |
| May 2025 | 10 | 30 | 100 | 300 |
| Jun 2025 | 11 | 32 | 121 | 352 |
| Jul 2025 | 12 | 34 | 144 | 408 |
| Aug 2025 | 13 | 36 | 169 | 468 |
| Sep 2025 | 14 | 38 | 196 | 532 |
| Oct 2025 | 15 | 40 | 225 | 600 |
| Nov 2025 | 16 | 42 | 256 | 672 |
| Dec 2025 | 17 | 44 | 289 | 748 |
| Sums | 153 | 486 | 1785 | 5100 |

$$ b=\frac{18(5100)-153(486)}{18(1785)-153^2}=\frac{17442}{8721}=2 $$

$$ a=\frac{486-2(153)}{18}=10 $$

Therefore the fitted equation is cases equal to 10 plus 2 times the time index.

| Forecast month | Substitution | Forecast cases |
| --- | --- | --- |
| January 2026 | 10 plus 2 times 18 | 46 |
| February 2026 | 10 plus 2 times 19 | 48 |
| March 2026 | 10 plus 2 times 20 | 50 |

The current engine reproduced these coefficients and forecasts. A perfect straight-line example can produce zero test error; that is a property of this artificial example and is not evidence of real-world forecasting performance.

<!-- PAGE -->

## 5 Seasonal regression and data readiness

### Capturing recurring calendar months

With at least 30 complete consecutive monthly observations, the code enables a trend plus eleven month indicators. January is the reference month, so there is no separate January indicator. This avoids fitting twelve month indicators together with an intercept. [R3]

$$ \hat{C}_t=\max(0,\beta_0+\beta_1t+\sum_{m=2}^{12}{\gamma_m D_{m,t}}) $$

D is 1 when the observation belongs to the indicated calendar month and 0 otherwise. A positive November coefficient represents a fitted November difference relative to January after accounting for the time trend.

**Coefficient illustration:** if the fitted intercept is 10, slope is 2 and the November effect is 20, a November observation with time index 22 has a fitted count of 10 plus 44 plus 20, or 74. In January, the November effect is not added. These example coefficients are explanatory; the application estimates its coefficients from records.

A November 2025 spike therefore does not by itself establish a January 2026 outbreak. The seasonal model needs repeated monthly history, and the observed surveillance signal still compares actual reports with its defined baseline. Current predictors do not include weather or a separate symptom stream.

### Rules applied before publishing forecasts

| Rule | Current implementation |
| --- | --- |
| Minimum trial history | 12 recorded complete months |
| Recommended history | Aim for 24 to 36 months; 36 is the returned recommendation |
| Seasonal model | At least 30 complete consecutive months |
| Interior missing month | Forecast withheld as missing periods |
| Latest complete month missing | Forecast withheld as stale data |
| Partial first or last month | Excluded from model fitting |
| Negative or invalid numeric observation | Excluded; a resulting missing month can block fitting |
| Live disease source not approved | Forecasts withheld as unverified source |
| User forecast horizon | 1 to 3 months ahead |

The history filter validates a past or current cutoff and a start no later than the cutoff; it uses a 1132-day maximum span as its approximate 36-month guard. Default history starts at the appropriate complete-month boundary. Leading missing periods are trimmed for fitting, but interior gaps and a stale ending are not filled with invented values.

Live source approval is matched to disease, barangay and a fingerprint of the recorded history. Changed observations can require renewed approval. Code uses counts, not forecasts, for the observed screening calculation in Section 2.

Source: `forecast_math.monthly_forecast`, `forecast_service.forecast_filters` and `build_disease_series`.

<!-- PAGE -->

## 6 Measuring forecast error

The system evaluates one-month-ahead predictions in chronological order. For each test month it fits using earlier observations only, predicts that month and then compares with the actual report. It does not fit using the future actual value being tested. [R4]

$$ e_j=C_j-\hat{C}_j $$

$$ \mathrm{MAE}=\frac{\sum_{j=1}^{q}{|e_j|}}{q} $$

$$ \mathrm{RMSE}=\sqrt{\frac{\sum_{j=1}^{q}{e_j^2}}{q}} $$

q is the number of evaluated test months. MAE is the average absolute error in cases or medicine units. RMSE uses the same unit and places more weight on large errors. Lower values mean smaller errors on the evaluated periods; they do not establish a guaranteed future accuracy percentage.

### Worked example

| Test month | Actual | Predicted | Error | Absolute error | Squared error |
| --- | --- | --- | --- | --- | --- |
| 1 | 30 | 28 | 2 | 2 | 4 |
| 2 | 40 | 43 | minus 3 | 3 | 9 |
| 3 | 50 | 49 | 1 | 1 | 1 |

$$ \mathrm{MAE}=\frac{2+3+1}{3}=2 $$

$$ \mathrm{RMSE}=\sqrt{\frac{4+9+1}{3}}\approx2.1602 $$

### Exact evaluation window in the code

For a trend-only series, testing starts at the larger of index 9 or n minus 6. For a seasonal series, it starts at the larger of index 24 or n minus 6. Thus, 12 observations yield three trend test months; 18 yield six trend test months; 30 yield six seasonal test months. The returned backtest contains at most six one-step test observations.

The baseline prediction is the same month one year earlier if that observation precedes the test month by twelve steps; otherwise it is the immediately preceding month. The engine returns baseline MAE and sets `beats_baseline` only when model MAE is strictly smaller.

**What is not currently computed:** an outbreak probability, a confidence percentage for an outbreak, a prediction interval, or a validated outbreak-classification accuracy score. The current outputs are point forecasts and MAE/RMSE diagnostics. Seasonal Linear Regression is the implemented forecasting approach, not ARIMA or a rolling-average forecast.

Source: `forecast_math.monthly_forecast` and `analytics_imports.paired_medicine_forecast`.

<!-- PAGE -->

## 7 Medicine demand forecasting

The application distinguishes general consumption forecasting from a fitted association between disease cases and medicine use. A medicine must be matched by facility, name, dosage or strength and form. Tablets and bottles, or different formulations, must not be mixed in one series.

### Method A Recorded consumption over time

$$ \hat{U}_t=\max(0,a_u+b_ut) $$

Monthly dispensing quantities form the response series. The same monthly Linear Regression engine, complete-period rules and optional month effects are used. Supply requests and receipt history are reported separately; they are not automatically treated as patient consumption.

### Method B Verified cases to medicine usage

$$ \hat{U}_{t+h}=\max(0,c+d\hat{C}_{t+h}) $$

$$ d=\frac{n\sum_{i=1}^{n}{C_iU_i}-(\sum_{i=1}^{n}{C_i})(\sum_{i=1}^{n}{U_i})}{n\sum_{i=1}^{n}{C_i^2}-(\sum_{i=1}^{n}{C_i})^2} \qquad c=\bar{U}-d\bar{C} $$

c and d are learned from matching historical case and dispensing records. d is an estimated aggregate association in inventory units per case; it is not a prescribed dose, treatment instruction or proof of causation.

The current paired model requires at least 18 matching complete periods, a ready disease forecast, a nonnegative fitted slope, and at least three chronological end-to-end test errors. Its test pipeline predicts disease cases from earlier periods and feeds those predicted cases into the medicine model. It does not substitute actual future cases into a test prediction.

### Worked example using the Section 4 history

Suppose each historical month also records medicine use equal to 50 plus 5 times recorded cases. The 18 matching pairs fit c equal to 50 and d equal to 5. January through March disease forecasts are 46, 48 and 50 cases.

$$ \hat{U}_{Jan}=50+5(46)=280 $$

| Forecast month | Cases forecast | Medicine forecast |
| --- | --- | --- |
| January 2026 | 46 | 280 units |
| February 2026 | 48 | 290 units |
| March 2026 | 50 | 300 units |

Total forecast use across the three months is 870 units. Current code reproduced this example. In this artificial dataset the consumption trend produces the same forecast as the paired model; actual datasets need not agree.

Source: `forecast_math.monthly_forecast`, `analytics_imports.paired_medicine_forecast` and `stock_forecast.medicine_analysis`.

<!-- PAGE -->

## 8 Medicine model selection and daily usage

### Selecting the planning forecast

When a ready, verified case-to-usage model is available, its predictions replace the consumption-only predictions for stock planning. The system does not add the two complete forecasts together, which would double-count demand.

$$ D_{plan}=D_{paired}\ \mathrm{if\ ready};\quad D_{plan}=D_{consumption}\ \mathrm{otherwise} $$

$$ D_{baseline}=\sum_h{\hat{U}_{consumption,h}} $$

$$ D_{additional}=\sum_h{\hat{U}_{paired,h}}-D_{baseline} $$

The displayed additional-demand difference can be negative. It is a comparison between planning models, not automatically an extra quantity that must be added to a separate full forecast.

For the live paired path, the code requires exactly one imported disease-pair group for the formulation, a ready source-verified disease series and matching case totals. Verified imported monthly usage replaces in-app usage for the same facility, formulation and month; it is not added to it. If the selected history includes marked stockout months, forecasts are suppressed because observed dispensing may understate demand.

### Average daily recorded usage

For in-app dispensing records, the usual observation window is 90 days, unless changed in policy:

$$ u=\frac{\mathrm{UnitsDispensedInWindow}}{\mathrm{ObservationDays}} $$

The denominator is the configured observation-window length, not just the number of days that had a dispensing transaction. For imported live monthly totals, a recent daily rate is calculated from the last three complete months when all are present:

$$ u_{import}=\frac{U_1+U_2+U_3}{d_1+d_2+d_3} $$

d is the actual number of calendar days in each month. The isolated test path uses available qualifying recent imported rows; its rate must not be described as a verified live measure.

### Manual factor helper is not the active planning formula

There is a helper that can calculate a positive predicted case increase multiplied by a reviewed usage factor. However, current `medicine_analysis` discards that uplift and passes an empty uplift into stock calculation. Manual association factors are marked not included. Do not present that unused uplift as the active medicine forecast or as a dosing formula.

The paired predictions may influence restock quantity, but the current `disease_demand_risk` flag depends on that empty uplift and therefore remains false through this path. General stock reviews can still be created from a positive suggested restock.

Source: `stock_forecast.medicine_analysis`, `disease_uplift` and `analytics_imports.test_analysis`.

<!-- PAGE -->

## 9 Current stock and stock risk

### Usable and free stock

$$ A=\sum_{l \in L_{usable}}{q_l} \qquad F=\max(0,A-R) $$

A lot is usable when its expiry is known and is today or later, and its issued date is absent or is today or earlier. Unknown-expiry, expired and not-yet-issued lots are excluded from usable stock. R is the recorded reservation quantity and F is free available stock.

### Days of supply and reorder point

$$ \mathrm{DaysOfSupply}=\frac{F}{u} $$

$$ \mathrm{ReorderPoint}=\left\lceil uL+S\right\rceil $$

u is average daily usage, L is lead time in days, and S is safety stock in inventory units. If there is no positive usable daily rate, the current implementation reports these measures as unavailable rather than an infinite number of supply days.

| Policy setting | Source-code default |
| --- | --- |
| Usage observation window | 90 days |
| Supply lead time | 14 days |
| Safety stock | 0 units |
| Target replenishment coverage | 30 days |
| Critical supply boundary | 7 days |
| Low supply boundary | 14 days |

Environment settings and the latest saved CHO planning policy can override these defaults. The examples may deliberately use a nonzero safety stock; they do not establish the currently saved operational policy.

### Classification in evaluation order

| Condition for a current stock snapshot | Status |
| --- | --- |
| No usable stock, with lot or usage evidence | Out of stock, except the all-unknown-expiry case |
| All raw stock has unknown expiry | Insufficient data |
| Positive usage and free stock zero or supply days at most the critical boundary | Critical |
| Positive usage and supply days at most the low boundary or free stock at most reorder point | Low |
| Positive usage with none of the preceding conditions | Adequate |
| No adequate evidence for the preceding rules | Insufficient data |

**Example:** usable stock 120, reservations 20 and daily usage 20 give 100 free units and five supply days. A 14-day lead time plus 20 safety units gives a reorder point of 300. Five supply days is critical.

<!-- PAGE -->

## 10 Restock quantity and stock projection

### Convert monthly forecast to daily demand

$$ d_j=\frac{\hat{U}_{month(j)}}{\mathrm{CalendarDays}_{month(j)}} \qquad D_T=\sum_{j=1}^{T}{d_j} $$

The daily schedule starts tomorrow. It spreads each monthly prediction evenly across that month's actual calendar days. This is a planning assumption, not an observed daily disease or dispensing pattern.

### Net supply and suggested restock

$$ N_T=A-R+I_T-E_T $$

$$ Q=\max\left(0,\left\lceil D_T+S-N_T\right\rceil\right) $$

I contains confirmed dispatched arrivals expected within the target window. Requested and approved orders are not counted as confirmed supply. Overdue or unconfirmed transfers are excluded from expected arrivals. Arrival date is dispatch date plus configured lead time; lot eligibility is checked at the relevant date.

E counts only units that expire unused in the simulated window, not every unit belonging to a lot whose expiry lies in that window. The simulation reserves stock from earliest-expiring lots, then processes each day's arrivals, removes expired quantities and consumes demand from earliest-expiring stock. The first day with unmet demand is the projected shortage date.

The code reports a projected balance over the full forecast schedule, which can differ from the target-window net supply used for Q. A negative projected balance represents estimated unmet units. It does not mean that the physical inventory record becomes negative.

### Worked computation from the January medicine forecast

Use the Section 7 forecast of 280 January units. For this simulated snapshot, today and the cutoff are both 31 December 2025, target coverage is 30 days, and safety stock is 20 units.

$$ D_{30}=\frac{280}{31}\times30=270.9677 $$

| Inventory input | Units |
| --- | --- |
| Usable stock A | 100 |
| Reservations R | 10 |
| Confirmed arrival within the window I | 40 |
| Stock expiring unused E | 20 |
| Net supply N | 110 |

$$ Q=\left\lceil270.9677+20-110\right\rceil=181\ \mathrm{units} $$

For verification, the initial lots were 30 units expiring on the snapshot day and 70 units expiring in December 2026. Ten units were reserved from the first lot; its remaining 20 expire unused tomorrow. Forty unexpired units arrive on 10 January. The engine returned a shortage date of 8 January and suggested restock of 181 units. This tests the formula; it does not create an actual order.

Suggested restock is unavailable if the full target schedule is not covered, the required forecast is not ready, or the stock snapshot is not current. The final quantity uses four-decimal demand precision before rounding up.

<!-- PAGE -->

## 11 GIS case concentration and clusters

### Geographic counts

The map adds stored cases per purok, optionally scoped by disease, barangay or purok ID. Its current endpoint does not accept the descriptive page's reporting-date filter, so map totals can cover a different period from a selected historical chart. The map SQL uses zero when a purok has no joined case total; that is a display rule, not proof of an explicit zero report.

### Distance between point centers

For geographic grouping, the code uses the Haversine distance. Latitudes and longitudes are converted to radians, and the Earth radius is approximated as 6371 km.

$$ a=\sin^2\left(\frac{\Delta\phi}{2}\right)+\cos(\phi_1)\cos(\phi_2)\sin^2\left(\frac{\Delta\lambda}{2}\right) $$

$$ d=2(6371)\operatorname{atan2}(\sqrt{a},\sqrt{1-a}) $$

Points with positive cases are sorted from largest to smallest. Each point joins the first existing cluster whose current center is within 1.2 km; otherwise it starts a new cluster. This is the implemented greedy grouping rule, not DBSCAN or a statistical significance test.

### Case weighted center

$$ \phi_{new}=\frac{C_{old}\phi_{old}+c_p\phi_p}{C_{old}+c_p} $$

$$ \lambda_{new}=\frac{C_{old}\lambda_{old}+c_p\lambda_p}{C_{old}+c_p} $$

The cluster count becomes the old count plus the point's cases. The affected-purok count increases by one for each added point. Points without coordinates or with nonpositive case counts are excluded from this grouping.

| Cluster cases | Displayed cluster risk |
| --- | --- |
| At least 30 | High |
| At least 10 but below 30 | Watch |
| Below 10 | Low |

**Example:** 20 cases at latitude 13.94 and 10 cases at latitude 13.95 give weighted latitude 13.943333 if the points meet the distance rule. Their total is 30, so the display class is high. Longitude is weighted in the same way.

These classes and the 1.2 km radius are code parameters, not confirmed outbreak boundaries. A high raw count does not adjust for population size. No implemented population-rate formula should be claimed for this view.

Source: `core/queries/gis.py` and `core/analytics/outbreak_metrics.py`.

<!-- PAGE -->

## 12 Legacy dashboard risk calculations

The default outbreak endpoint still supplies summary data to dashboards and older views. The descriptive overview and regression outputs have separate meanings. These compatibility calculations are documented so an old dashboard badge is not mistaken for the six-month screening rule.

### Disease risk thresholds used by the legacy bucket

| Disease label | Threshold T |
| --- | --- |
| Dengue | 10 |
| Leptospirosis | 5 |
| Measles | 3 |
| Cholera | 3 |
| Typhoid Fever | 5 |
| Influenza like illness | 10 |
| COVID 19 | 5 |
| Hand Foot and Mouth Disease | 5 |

An unlisted GIS disease receives a fallback threshold of 10. In this legacy calculation, **high** means GIS cases at least T or recent referrals at least T; **watch** means either count is positive; otherwise the level is **normal**. The GIS count used for this comparison is the bucket's accumulated GIS total, not exclusively its latest 30 days.

### Legacy trend and prediction labels

$$ S_{current}=G_{recent30}+R_{recent30} $$

$$ S_{previous}=G_{previous30}+R_{previous30} $$

The trend is increasing, decreasing or stable according to whether the first signal is greater than, less than or equal to the second. GIS recent cases and matching referrals are mixed indicators here. They must not be described as a deduplicated count of distinct patients; a referral may already have contributed to GIS data.

The next-month forecast is the sum of ready forecast series matching the disease. If the matching forecasts are not all ready, the projected value is unavailable. When a projection exists, the compatibility prediction label is selected in this order:

| First matching rule | Label |
| --- | --- |
| Current risk high or projected cases at least T | Critical |
| Otherwise trend increasing | Elevated |
| Otherwise projected cases positive | Watch |
| Otherwise | Low |

Critical and elevated legacy alerts are returned as dashboard-only notices with email status not sent. The resource suggestions are predefined text selected by disease and risk, limited to four messages; they are not numerically fitted medicine-quantity estimates.

These application thresholds are not official outbreak criteria. Explain the Section 2 surveillance signal and its CHO review trail separately. Implementation locations are listed in Section 14.

<!-- PAGE -->

## 13 Review workflow and interpretation

### From a calculated signal to a BHC advisory

1. A surveillance refresh compares complete recorded disease months and saves unusual increases for the relevant disease, barangay and reporting period.
2. Active CHO users receive a review notification. CHO may put the signal under review, verify it or dismiss it, with notes.
3. The BHC advisory action requires the signal's application status to be verified. Repeating an already recorded notify action does not create another decision.
4. Recipients are active BHC accounts matching the signal's barangay designation or facility-derived barangay. The code does not automatically identify an exact originating referral facility when residence and referral source differ.
5. In-app notifications are stored. SMS depends on recipient preferences, configured delivery and delivery processing; a displayed advisory is not proof of delivered SMS or email.

The review endpoint checks application status and CHO permissions. It does not by itself establish that a clinical diagnosis, an official outbreak declaration or a separate source-verification requirement has been satisfied. The reviewer remains responsible for interpreting the evidence. [R1]

### Stock review counters and notifications

The stock summary counts distinct BHC facility IDs with low, critical or out-of-stock classifications. Pending pharmacist reviews count pending recommendation records linked to unresolved alerts in scope; this is not necessarily the number of medicines or facilities.

An unusual-signal counter counts records currently in unusual or under-review status. It is a count of review signals, not the number of confirmed outbreaks. A positive replenishment recommendation can create a pharmacist review even when a current-usage stock badge is adequate.

### Explaining the method to the panel

“Una, sinusuma namin ang recorded cases per disease, barangay at month. Kinukumpara namin ang latest complete month sa average ng nakaraang six months para makita ang unusual increase. Hiwalay dito, gumagamit kami ng Linear Regression para mag-estimate ng future case counts. Para sa medicines, ginagamit namin ang recorded dispensing history o isang fitted model mula sa verified case and usage pairs. Kinukumpara ang expected demand sa usable stock, reservations, expected arrivals at expiry para makagawa ng suggested restock. CHO at pharmacist ang nagre-review ng alerts at recommendations.”

For the worked chain in this document, the January estimate is **46 cases**, the fitted medicine estimate is **280 units**, and the 30-day inventory calculation recommends **181 units** of restock. The final number depends on the stated stock and policy assumptions; it is not a universal medicine requirement for 46 patients.

### Important boundaries

The current engine does not predict disease from free-text symptoms as a separate fitted model. It does not calculate outbreak probability, population-adjusted incidence, confidence intervals or official declaration thresholds. Test uploads remain separate from live reports and do not create real stock movements, advisory decisions or actual recipients.

<!-- PAGE -->

## 14 Implementation map and references

### Code locations for checking the formulas

Paths below are relative to the project root. They identify the implementation inspected for this document.

| Computation | Primary source |
| --- | --- |
| Descriptive totals and breakdowns | `backend/core/analytics/descriptive_analytics.py` |
| Six month baseline and signal | `backend/core/analytics/surveillance_service.py` |
| Regression and error metrics | `backend/core/analytics/forecast_math.py` |
| Filters and source approval | `backend/core/analytics/forecast_service.py` |
| Case to medicine model | `backend/core/views/analytics_imports.py` |
| Usage stock and replenishment | `backend/core/analytics/stock_forecast.py` |
| GIS aggregate counts | `backend/core/queries/gis.py` |
| Cluster and legacy risk rules | `backend/core/analytics/outbreak_metrics.py` |
| Overview and review endpoints | `backend/core/views/analytics.py` |
| Legacy endpoint composition | `backend/core/views/gis.py` |
| Configurable defaults | `backend/mediflow/settings.py` |
| Descriptive percentages | `frontend/src/components/users/shared/AnalyticsOverview.jsx` |
| Monthly comparison labels | `frontend/src/components/users/shared/DiseaseReportHistory.jsx` |

The 18-month regression, case-to-medicine chain, screening example and stock scenario were evaluated directly with the current calculation functions. No operational database, source approval, stock quantity or notification recipient was changed to prepare these examples. Earlier Word documents in this folder describe a previous moving-average design; this document describes the inspected Linear Regression implementation.

### Supporting statistical and epidemiological references

**R1 CDC** — [Principles of Epidemiology Lesson 6 Section 2 Steps of an Outbreak Investigation](https://archive.cdc.gov/www_cdc_gov/csels/dsepd/ss1978/lesson6/section2a.html). Supports the distinction between an apparent increase, a geographic cluster and an investigated outbreak. It does not validate MediCENA's configured numerical thresholds.

**R2 NIST** — [Engineering Statistics Handbook Least Squares](https://www.itl.nist.gov/div898/handbook/pmd/section4/pmd431.htm). Supports least squares estimation, the squared-error objective and the straight-line coefficient formulas.

**R3 Hyndman and Athanasopoulos** — [Forecasting Principles and Practice Time Series Regression Models](https://otexts.com/fpp3/regression.html). Supports trend regressors, seasonal dummy variables and predictive regression interpretation.

**R4 Hyndman and Athanasopoulos** — [Forecasting Principles and Practice The Forecasters Toolbox](https://otexts.com/fpp3/toolbox.html). Supports chronological forecast evaluation, MAE, RMSE and comparison with simple forecasting baselines.

References were checked on 20 November 2026. Standard statistical formulas explain the method; system-specific thresholds, readiness gates, stock rules and workflow behavior come from the local source code.
