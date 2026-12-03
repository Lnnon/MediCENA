# MediCENA analytics rebuild using Linear Regression

Design basis confirmed on 19 November 2026. Implementation update: the application now uses least-squares Linear Regression for monthly disease and medicine-consumption forecasts. Matching, verified imported case/usage periods can also fit a separate case-to-medicine regression. An isolated CSV test workspace demonstrates the chain without changing live GIS, stock or notifications. See `Analytics_Import_and_Test_Guide.md` for the implemented behavior and current data requirements. Earlier Word documents describe the previous moving-average implementation.

## What the system will answer

1. **Where are reported cases concentrated?** The GIS displays observed cases by patient residence, disease and selected reporting period.
2. **How many cases might be reported next?** A disease regression model estimates a future case count from verified historical observations.
3. **How much medicine might a BHC need?** A separately fitted medicine regression model relates comparable historical case counts to actual medicine use.
4. **How much should be replenished?** An inventory calculation compares estimated demand with usable stock, reservations, expected arrivals, expiry and approved safety stock. The pharmacist reviews the recommendation.

## The two regression models

For a simple explanation of disease forecasting:

`Forecast cases = a + b × time index`

Here, the time index identifies successive reporting periods. The coefficients `a` and `b` are estimated from historical case counts by least squares. They are not manually selected. A time index alone models a straight trend. To represent recurring months, a seasonal version can add month indicators while remaining a Linear Regression model. Do not use calendar month numbers alone as a continuous trend: December followed by January is not a backward movement in time.

For disease-associated medicine planning:

`Forecast medicine units = c + d × forecast cases`

The medicine model has its own fitted coefficients. Training pairs must contain actual case counts and actual medicine use from comparable periods and the same defined facility service population. Match the medicine formulation and units. Episode-linked dispensing is preferred when attributing medicine use to a particular disease. Aggregate associations must be described as predictive associations, not treatment rules or proof of causation.

If episode linkage is unavailable, do not infer that every prescription for a patient treated that month belongs to the selected disease. If only general consumption history is valid, a separately labelled consumption forecast can be considered; it must not be presented as a validated disease-associated forecast.

## One connected example

All numbers below are simulated to explain the computations. They are not training data or evidence of forecast accuracy.

| Historical period | Disease cases | Medicine A units dispensed |
| --- | ---: | ---: |
| 1 | 10 | 100 |
| 2 | 20 | 150 |
| 3 | 30 | 200 |

The simple disease trend in this example gives `cases = 10 × time index`. Period 4 therefore has an illustrative estimate of 40 cases.

The fitted medicine relationship is `units = 50 + 5 × cases`. Substituting 40 forecast cases gives 250 forecast units. These coefficients are fitted to the sample pairs; the coefficient 5 is not a prescribed dose. Three perfectly aligned sample points are not sufficient to validate either model.

With 100 usable unreserved units, 20 safety units and no incoming or unused expiry in this simplified example:

`Suggested restock = max(0, round up(250 + 20 − 100)) = 170 units`

The GIS identifies location. The first model estimates cases. The second model estimates medicine quantities. The inventory calculation produces a replenishment suggestion. CHO and pharmacist review remain separate decisions.

## What the current data can support

The read-only inspection on 19 November 2026 found:

- The configured GIS contains **17,233 aggregate case rows**, not 17,233 distinct patients.
- **12,048 rows are explicitly labelled synthetic demo records** through the four `[DEMO]` disease names and the `Synthetic demo data` category. Keep these out of real-data evaluation and public-health claims.
- **5,184 other rows** cover eight disease names, 18 puroks and July 2023 through June 2026. Their provenance still requires verification; a mock-data seeding command also exists in the repository. A name without `[DEMO]` does not establish authenticity.
- One further GIS row is dated 13 November 2026. Overall, **17,232 of 17,233 rows use a month-start date**. Historical weekly observations cannot be reconstructed by splitting these monthly aggregates into invented weeks.
- The local application has **8 dispensing records**, across June and November 2026 and one facility. This is not an adequate series for reliable disease-associated medicine forecasting.
- Dispensing records have patient, facility, medicine, date and quantity fields, but no direct episode, disease, referral or consultation foreign key. The disease attribution link needs to be designed.

No database records were changed during this inspection.

## Rebuild order

1. Verify and classify data sources. Keep real and synthetic datasets separate in model inputs, views and evaluation reports. Check geographic coverage, missing periods, stockouts and reporting changes.
2. Define a case episode and structured disease classification. Record residence, referring facility, onset/report dates and follow-up assessment. Link prescriptions and dispensing to the relevant episode or consultation.
3. Build observed-data GIS and trend views. Use monthly history where that is the available resolution; collect genuine dated reports for later weekly analysis.
4. Fit and evaluate the disease Linear Regression model. Display the actual/forecast distinction, cutoff, horizon, coefficients, evaluation period and limitations. Check negative count predictions and model assumptions before choosing any output constraint; evaluate the resulting complete pipeline.
5. Fit the medicine model only when paired data are sufficient and comparable. Evaluate the full chain using predicted cases available at forecast time, rather than actual future case counts. Account for stockouts, which can make observed dispensing lower than true demand.
6. Add reviewed stock recommendations and CHO advisories. Forecast counts and observed increases are evidence for review; they are not automatic confirmed-outbreak declarations.

## What to show the panel

Demonstrate one selected disease, area, reporting period and medicine formulation from input through final output. Show where coefficients came from and compare predictions with later observations in chronological holdout or rolling-origin tests. Report case and medicine errors separately. Also evaluate the medicine forecast produced by the complete case-to-medicine chain.

Do not claim that the current sample or synthetic dataset proves real-world outbreak accuracy. A Linear Regression forecast of case counts does not by itself estimate the probability of an outbreak. That requires defined and verified outbreak outcomes and its own evaluation.

## References

- Hyndman and Athanasopoulos, [Time series regression models](https://otexts.com/fpp3/regression.html): least squares, trend, seasonal predictors and the difference between association and causation.
- Hyndman and Athanasopoulos, [The forecaster's toolbox](https://otexts.com/fpp3/toolbox.html#time-series-cross-validation): chronological evaluation using observations not available during fitting.
- WHO TDR, [Dengue early warning and response operational guide](https://tdr.who.int/publications/i/item/operational-guide-using-the-web-based-dashboard-early-warning-and-response-system-%28ewars%29-for-dengue-outbreaks): historical analysis, local indicators and reviewed response.
