import { displayNumber } from './analyticsDisplay'
import './ForecastEvaluation.css'

export default function ForecastEvaluation({ evaluation, unit = 'cases', isTest = false, isInternalValidation = false }) {
  const evaluated = Number(evaluation?.test_months) > 0
  const reduction = evaluated && Number.isFinite(evaluation?.mae_reduction_percent) ? evaluation.mae_reduction_percent : null
  const interpretation = reduction == null
    ? evaluation?.mae_reduction_reason || 'No baseline comparison is available for this selection.'
    : reduction > 0 ? `${displayNumber(reduction)}% lower MAE than the baseline.`
      : reduction < 0 ? `${displayNumber(Math.abs(reduction))}% higher MAE than the baseline.`
        : 'The regression and baseline have the same MAE.'
  const metric = (value) => evaluated && value != null ? `${displayNumber(value)} ${unit}` : 'Not evaluated'

  return <section className="forecast-evaluation" aria-label="Forecast evaluation">
    <div className="forecast-evaluation-heading"><h3>Forecast evaluation</h3><span>{isInternalValidation ? 'Internal validation · ' : isTest ? 'Simulation · ' : ''}{evaluated ? `${evaluation.test_months} one-month holdout predictions` : 'Not yet evaluated'}</span></div>
    <dl className="forecast-evaluation-metrics">
      <div><dt>MAE</dt><dd>{metric(evaluation?.mae)}</dd></div>
      <div><dt>RMSE</dt><dd>{metric(evaluation?.rmse)}</dd></div>
      <div><dt>Baseline MAE</dt><dd>{evaluated && evaluation?.baseline_mae != null ? `${displayNumber(evaluation.baseline_mae)} ${unit}` : 'Unavailable'}</dd></div>
      <div><dt>MAE reduction</dt><dd className={reduction != null && reduction < 0 ? 'forecast-evaluation-worse' : undefined}>{reduction == null ? 'Unavailable' : `${displayNumber(reduction)}%`}</dd></div>
    </dl>
    <p className="forecast-evaluation-note">{evaluated ? interpretation : 'No chronological test results are available for this selection.'} Percentage reduction compares errors with the baseline; it is not absolute prediction accuracy or outbreak probability.</p>
    <details>
      <summary>View evaluation computation</summary>
      <p>MAE = sum of absolute forecast errors ÷ number of test observations.</p>
      <p>RMSE = square root of (sum of squared forecast errors ÷ number of test observations).</p>
      <p>MAE reduction (%) = (baseline MAE − regression MAE) ÷ baseline MAE × 100.</p>
      <p>{evaluation?.baseline_method ? `Baseline: ${evaluation.baseline_method}.` : 'A baseline forecast is required for each test observation.'} The percentage is unavailable when baseline MAE is zero. Negative values mean higher error.</p>
      <p>Each test prediction uses earlier observations only. The percentage is calculated from unrounded test errors.</p>
    </details>
  </section>
}
