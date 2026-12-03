import { useSuccessToast } from './appToast'
import StatusBadge from './StatusBadge'
import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowRight, BarChart3, CalendarDays, CheckCircle2, ChevronDown, Database,
  Info, Loader2, MapPin, Package, Pill, Target, TrendingUp,
} from 'lucide-react'
import {
  analyticsError, approveDiseaseSource, fetchDiseases, fetchForecastAnalysis, fetchMedicineAssociations,
  fetchMedicineForecast, refreshAnalyticsAlerts, saveMedicineAssociation,
} from '../../../services/gis'
import StockForecastTable, { StockExportButton } from './StockForecastTable'
import AnalyticsPlanningSettings from './AnalyticsPlanningSettings'
import ForecastChart from './ForecastChart'
import ForecastEvaluation from './ForecastEvaluation'
import { dateLabel, displayNumber, riskLabel, riskOrder, stockKey } from './analyticsDisplay'
import { forecastDateWindow, historyDateError, reportingToday } from './forecastDateRange'
import './PanelEnhancements.css'
import './AnalyticsPlanning.css'
import './AnalyticsWorkspace.css'

const monthLabel = (value) => new Date(`${value.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-PH', { month: 'short', year: '2-digit' })
const variantLabel = (row) => [row.medicine, row.dosage, row.medicine_type].filter(Boolean).join(' · ')
const uniqueBy = (items, getKey) => [...new Map(items.map((item) => [getKey(item), item])).values()]
const emptyFilters = { start_date: '', end_date: '', disease_id: '', barangay: '', medicine_category: '', horizon: '3', facility_id: '', variant: '', test_dataset_id: '' }
const modes = { disease: 'Disease Cases', demand: 'Medicine Demand', stock: 'Medicine Stock Risk' }

function SeriesData({ series }) {
  return <>
    <p>Method: {series.method} · {series.observed_months} recorded complete months · Last observation: {series.last_observed_month ? monthLabel(series.last_observed_month) : 'None'}</p>
    <p>Backtest: {series.evaluation.test_months} rolling one-month holdouts · MAE {displayNumber(series.evaluation.mae)} · RMSE {displayNumber(series.evaluation.rmse)}</p>
    {series.formula && <p>{series.formula}{series.coefficients?.time_index != null && ` · t starts at zero in ${series.time_origin ? monthLabel(series.time_origin) : 'the first recorded month'}.`}</p>}
    {series.coefficients && <dl className="analytics-data-grid">{Object.entries(series.coefficients).map(([name, value]) => <div key={name}><dt>{name.replaceAll('_', ' ')}</dt><dd>{Number(value).toLocaleString('en-PH', { maximumFractionDigits: 6 })}</dd></div>)}</dl>}
    {series.evaluation.baseline_mae != null && <p>Comparison baseline MAE: {displayNumber(series.evaluation.baseline_mae)}. {series.evaluation.beats_baseline ? 'The regression had lower error in this backtest.' : 'The regression did not improve on the baseline in this backtest.'}</p>}
    {series.output_constraint && <p>{series.output_constraint}</p>}
    <details className="analytics-series-values"><summary>View monthly values</summary><div className="analytics-table-scroll"><table className="cho-medicine-request-table"><thead><tr><th>Month</th><th>Recorded</th><th>Forecast</th></tr></thead><tbody>
      {[...series.history, ...series.forecasts].map((row) => <tr key={row.month}><td>{monthLabel(row.month)}</td><td>{row.actual === null ? 'Missing' : displayNumber(row.actual)}</td><td>{displayNumber(row.predicted)}</td></tr>)}
    </tbody></table></div></details>
  </>
}

function DiseaseAssociationEditor({ medicines, diseaseId }) {
  const showSuccessToast = useSuccessToast()
  const [diseases, setDiseases] = useState([])
  const [saved, setSaved] = useState([])
  const [open, setOpen] = useState(false)
  const [disease, setDisease] = useState('')
  const [medicine, setMedicine] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const variants = uniqueBy(medicines.filter((row) => row.dosage && row.medicine_type), (row) => row.variant_key)
  const choice = variants.find((row) => String(row.medicine_id) === medicine)
  const existing = saved.find((row) => String(row.disease_id) === disease && row.variant_key === choice?.variant_key)

  const toggle = async (event) => {
    if (!event.currentTarget.open || open) return
    setOpen(true)
    setDisease(diseaseId)
    try {
      const [items, associations] = await Promise.all([fetchDiseases(), fetchMedicineAssociations()])
      setDiseases(items)
      setSaved(associations)
    } catch (error) {
      setOpen(false)
      setMessage(analyticsError(error, 'Unable to load disease and medicine associations.'))
    }
  }
  const submit = async (event) => {
    event.preventDefault()
    const values = new FormData(event.currentTarget)
    setBusy(true)
    setMessage('')
    try {
      const savedRow = await saveMedicineAssociation({ disease_id: Number(disease), medicine_id: Number(medicine), association_type: values.get('association_type'), usage_factor: values.get('usage_factor') || null, evidence_reference: values.get('evidence_reference'), usage_assumptions: values.get('usage_assumptions'), status: values.get('status') })
      setSaved((rows) => [...rows.filter((row) => row.id !== savedRow.id), savedRow])
      showSuccessToast('Association review recorded.')
      setMessage('Apply Filters to recompute demand.')
    } catch (error) {
      setMessage(analyticsError(error, 'Unable to save the association review.'))
    } finally { setBusy(false) }
  }

  return <details className="analytics-expandable" onToggle={toggle}>
    <summary>Review disease-to-medicine associations</summary>
    <p className="panel-notice">Use documented dispensing evidence for the optional inventory units per additional reported case. An association can be approved for planning without a numeric usage factor.</p>
    <form onSubmit={submit}>
      <div className="panel-filter-form">
        <label>Disease<select value={disease} onChange={(event) => setDisease(event.target.value)} required><option value="">Select disease</option>{diseases.map((row) => <option key={row.id} value={row.id}>{row.disease_name}</option>)}</select></label>
        <label>Medicine / strength / form<select value={medicine} onChange={(event) => setMedicine(event.target.value)} required><option value="">Select formulation</option>{variants.map((row) => <option key={row.variant_key} value={row.medicine_id}>{variantLabel(row)}</option>)}</select></label>
      </div>
      <div className="panel-filter-form" key={`${disease}-${medicine}-${existing?.reviewed_at || ''}`}>
        <label>Association type<input name="association_type" defaultValue={existing?.association_type || ''} maxLength={80} required /></label>
        <label>Usage factor (optional)<input name="usage_factor" type="number" min="0" max="9999.9999" step="0.0001" defaultValue={existing?.usage_factor ?? ''} /></label>
        <label>Evidence reference<input name="evidence_reference" defaultValue={existing?.evidence_reference || ''} maxLength={255} required /></label>
        <label>Usage assumptions<textarea name="usage_assumptions" defaultValue={existing?.usage_assumptions || ''} maxLength={2000} rows={2} /></label>
        <label>Decision<select name="status" defaultValue={existing?.status || 'approved'}><option value="approved">Approve for planning</option><option value="revoked">Revoke</option></select></label>
        <button type="submit" disabled={busy || !medicine || !disease}>Save Review</button>
      </div>
    </form>
    {existing && <p className="panel-notice">Last reviewed by {existing.reviewer || 'staff'} · {dateLabel(existing.reviewed_at)}</p>}
    {message && <p role="status">{message}</p>}
  </details>
}

function SourceReview({ choice, analysis, onUpdated }) {
  const showSuccessToast = useSuccessToast()
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const submit = async (event) => {
    event.preventDefault()
    const reference = new FormData(event.currentTarget).get('reference')
    setBusy(true)
    try {
      await approveDiseaseSource({ disease_id: choice.disease_id, barangay: choice.barangay, fingerprint: choice.source_fingerprint, start_date: analysis.filters.start, end_date: analysis.filters.end, source_reference: reference })
      onUpdated()
      showSuccessToast('Source verification recorded.')
    } catch (error) { setMessage(analyticsError(error, 'Unable to record source verification.')) }
    finally { setBusy(false) }
  }
  return <details className="analytics-expandable">
    <summary>Verify selected GIS source observations</summary>
    <form className="panel-filter-form" onSubmit={submit}>
      <label>Verified source reference<input name="reference" maxLength={255} required /></label>
      <button type="submit" disabled={busy}>Record Source Verification</button>
    </form>
    {message && <p role="alert">{message}</p>}
  </details>
}

export default function ForecastPanel({ role = 'cho', onOpenMap, onInventory, onSupplyRequests, onFiltersChange, initialAnalysis, initialFilters }) {
  const workspaceId = useId()
  const [filters, setFilters] = useState({ ...emptyFilters, ...initialFilters, test_dataset_id: '', purok_fid: '', purok_name: '' })
  const [submitted, setSubmitted] = useState(filters)
  const [analysis, setAnalysis] = useState(null)
  const [type, setType] = useState(initialAnalysis || (role === 'pharmacist' ? 'stock' : 'disease'))
  const [selected, setSelected] = useState('')
  const [stockRisk, setStockRisk] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshMessage, setRefreshMessage] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [options, setOptions] = useState({ diseases: [], medicines: [] })
  const dateRangeRef = useRef(null)
  const today = reportingToday()
  const canPlan = role === 'cho' || role === 'pharmacist'
  const reload = () => setSubmitted((current) => ({ ...current }))
  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      setError('')
      try {
        const getForecast = role === 'pharmacist' ? fetchMedicineForecast : fetchForecastAnalysis
        const result = await getForecast(submitted)
        if (!active) return
        setAnalysis(result)
        setOptions((current) => ({
          diseases: uniqueBy([...current.diseases, ...result.diseases], (row) => row.disease_id),
          medicines: uniqueBy([...current.medicines, ...result.medicines], stockKey),
        }))
      } catch (failure) {
        if (active) { setError(analyticsError(failure, 'Unable to load forecasts. Check the selected dates and data sources.')); setAnalysis(null) }
      } finally { if (active) setLoading(false) }
    }
    load()
    return () => { active = false }
  }, [submitted, role])
  const barangays = [...new Set([...options.diseases, ...options.medicines].map((row) => row.barangay).filter(Boolean))].sort()
  const facilities = uniqueBy(options.medicines.filter((row) => !filters.barangay || row.barangay === filters.barangay), (row) => row.facility_id)
  const variants = uniqueBy(options.medicines.filter((row) => (!filters.facility_id || String(row.facility_id) === filters.facility_id) && (!filters.medicine_category || row.category === filters.medicine_category)), (row) => row.variant_key)
  const categories = [...new Set(options.medicines.map((row) => row.category).filter(Boolean))].sort()
  const medicineChoices = type === 'stock' && stockRisk ? (analysis?.medicines || []).filter((row) => row.stock_risk === stockRisk) : analysis?.medicines || []
  const choices = type === 'disease' ? analysis?.diseases || [] : medicineChoices
  const choiceKey = (item) => type === 'disease' ? `${item.disease_id}-${item.barangay}` : stockKey(item)
  const choice = choices.find((item) => choiceKey(item) === selected)
    || choices.find((item) => type === 'disease' ? item.status === 'ready' : item.consumption_forecast?.status === 'ready') || choices[0]
  const paired = type !== 'disease' && choice?.case_usage_forecast?.status === 'ready' ? choice.case_usage_forecast : null
  const series = type === 'disease' ? choice : paired ? { ...choice.consumption_forecast, ...paired, formula: 'Estimated units = intercept + cases coefficient × forecast cases' } : choice?.consumption_forecast
  const relatedStock = type === 'disease' && choice
    ? (analysis?.medicines || []).filter((row) => row.barangay === choice.barangay && row.related_diseases.some((item) => item.disease_id === choice.disease_id))
    : choice ? [choice] : []
  const latest = series?.history.filter((row) => row.actual != null).slice(-2) || []
  const update = (field, value, reset = {}) => setFilters((current) => ({ ...current, ...reset, [field]: value }))
  const refresh = async () => {
    setRefreshing(true)
    try {
      const result = await refreshAnalyticsAlerts()
      setRefreshMessage(`${result.new_stock_alerts} new stock alerts · ${result.new_reviews} new pharmacist reviews.`)
      reload()
    } catch (failure) { setRefreshMessage(analyticsError(failure, 'Unable to refresh stock alerts.')) }
    finally { setRefreshing(false) }
  }

  const rangeLabel = (start, end) => start || end ? dateLabel(start) + ' – ' + dateLabel(end) : 'Default date range'
  const forecastMonths = series?.forecasts || []
  const forecastWindow = forecastMonths.length ? [monthLabel(forecastMonths[0].month), monthLabel(forecastMonths.at(-1).month)] : []
  const forecastPeriod = forecastWindow.length ? [...new Set(forecastWindow)].join(' – ') : null
  const activeHorizon = analysis?.filters.horizon ?? submitted.horizon
  const tablePeriod = activeHorizon + ' month' + (Number(activeHorizon) === 1 ? '' : 's')
  const tableRows = type === 'disease' && relatedStock.length ? relatedStock : medicineChoices
  const title = choice ? (type === 'disease' ? choice.disease + ' — Reported Cases and Forecast' : choice.medicine + ' — Recorded Usage and Forecast') : 'Recorded History and Forecast'
  const dataNotice = analysis?.is_test ? 'Only the selected synthetic dataset and its sample stock snapshot are used.' : analysis?.gis_status === 'unavailable' && role !== 'pharmacist'
    ? 'GIS data is unavailable.'
    : 'Recorded observations and current inventory are used for this analysis.'
  const methodId = `${workspaceId}-method`
  const supplyId = `${workspaceId}-supply`
  const ready = series?.status === 'ready' && forecastMonths.length > 0
  const latestRecorded = latest.at(-1)
  const nextEstimate = ready ? forecastMonths[0] : null
  const changePercent = nextEstimate && latestRecorded?.actual > 0 ? (nextEstimate.predicted - latestRecorded.actual) / latestRecorded.actual * 100 : null
  const pendingFilters = Object.keys(emptyFilters).some((key) => String(filters[key]) !== String(submitted[key]))
  const dateError = historyDateError(filters.start_date, filters.end_date, today)
  const draftPeriod = dateError ? '' : forecastDateWindow(filters.end_date || analysis?.filters.end || today, filters.horizon)
  const generate = (next) => {
    const validation = historyDateError(next.start_date, next.end_date, today)
    if (validation) { setError(validation); return }
    if (dateRangeRef.current) dateRangeRef.current.open = false
    setError('')
    setSelected('')
    setLoading(true)
    setSubmitted({ ...next })
    onFiltersChange?.(next)
  }
  const isTest = Boolean(analysis?.is_test)
  const readinessTitle = ready ? isTest ? 'Test forecast available' : 'Forecast available' : {
    unverified_source: 'Source verification needed', insufficient_data: 'More recorded history is needed',
    missing_periods: 'There are gaps in this history', stale_data: 'The latest complete month is missing',
  }[series?.status] || 'No forecast is available for this selection'
  const readinessText = ready ? `${series.method} · ${series.observed_months} complete months · ${forecastPeriod}.${isTest ? ' Synthetic test data only.' : ''}`
      : series?.reason || 'Choose a recorded series or adjust the reporting scope. Missing data will not be replaced with invented values.'
  const stats = type === 'disease' ? [
    ['Latest recorded', latestRecorded?.actual, latestRecorded ? monthLabel(latestRecorded.month) + ' · cases' : 'No recorded observation'],
    ['Next-month estimate', nextEstimate?.predicted, nextEstimate ? monthLabel(nextEstimate.month) + ' · forecast cases' : 'Estimate not produced', 'estimated'],
    ['Change vs. latest', changePercent == null ? null : `${changePercent > 0 ? '+' : ''}${displayNumber(changePercent)}%`, changePercent == null ? 'Needs an available forecast and a positive baseline' : 'Forecast compared with the latest recorded month'],
  ] : type === 'stock' ? [
    ['Available stock', choice?.available_stock, 'Usable units after reservations'],
    ['Days of supply', choice?.days_of_supply, 'Based on recorded daily use'],
    ['Suggested restock', choice?.suggested_restock, 'Units · for pharmacist review', 'estimated'],
  ] : [
    ['Expected demand', choice?.forecast_total_units, tablePeriod + ' · forecast units', 'estimated'],
    ['Available stock', choice?.available_stock, 'Usable units after reservations'],
    ['Suggested restock', choice?.suggested_restock, 'Units · for pharmacist review'],
  ]
  const modeOptions = [
    ['disease', TrendingUp, 'Disease cases', 'Estimate future reported cases'],
    ['demand', Pill, 'Medicine demand', 'Estimate medicine usage'],
    ['stock', Package, 'Stock planning', 'Review supply and replenishment'],
  ].filter(([key]) => role !== 'pharmacist' || key !== 'disease')
  const detailRows = type === 'demand' && choice ? [
    ['Baseline demand', choice.baseline_demand], ['Additional disease-related demand', choice.additional_demand],
    ['Available stock', choice.available_stock], ['Projected stock balance', choice.expected_stock_balance],
    ['Suggested replenishment', choice.suggested_restock],
  ] : type === 'stock' && choice ? [
    ['Available stock', choice.available_stock], ['Average daily use', choice.average_daily_usage],
    ['Days of supply', choice.days_of_supply], ['Reorder point', choice.reorder_point], ['Demand during target coverage', choice.forecast_target_demand],
    ['Net stock during target coverage', choice.net_available_stock], ['Suggested replenishment', choice.suggested_restock],
  ] : []

  return <section className="analytics-reference analytics-redesign analytics-forecast-layout" aria-label="Predictive analytics workspace" aria-busy={loading}>
    {analysis?.is_internal_validation && <p className="aw-feedback" role="status">{analysis.provenance}</p>}
    {submitted.test_dataset_id && <p className="aw-test-notice" role="status"><strong>DEMO DATA</strong> · {analysis?.dataset?.name || 'Imported test dataset'}. Forecast calculations do not change live GIS, inventory or orders. CHO review and demo advisories are handled in Outbreak Analytics; demo SMS is disabled.</p>}
    <div className={`aw-mode-grid${modeOptions.length === 2 ? ' aw-two-modes' : ''}`} role="group" aria-label="What would you like to forecast?">
      {modeOptions.map(([key, Icon, label, description]) => <button className="aw-mode" type="button" key={key} aria-pressed={type === key} onClick={() => { setType(key); setSelected('') }}><Icon size={23} aria-hidden="true" /><span><strong>{label}</strong><small>{description}</small></span></button>)}
    </div>
    <form className="aw-card" noValidate onSubmit={(event) => {
      event.preventDefault()
      generate(filters)
    }}>
      <header className="aw-card-header"><div className="aw-step-heading"><span className="aw-step-number">1</span><div><h2>Choose your data</h2><p>Select the area, recorded history and how far ahead to estimate.</p></div></div><span className="aw-label">{modes[type]}</span></header>
      <div className="aw-filter-grid" role="group" aria-label="Reporting and forecast scope">
      {role !== 'pharmacist' && <label>Disease<select value={filters.disease_id} onChange={(event) => update('disease_id', event.target.value)}><option value="">All diseases</option>{options.diseases.map((item) => <option key={item.disease_id} value={item.disease_id}>{item.disease}</option>)}</select></label>}
      {canPlan && <label>Barangay<select value={filters.barangay} onChange={(event) => update('barangay', event.target.value, { facility_id: '', variant: '' })}><option value="">All barangays</option>{barangays.map((item) => <option key={item}>{item}</option>)}</select></label>}
      <div className="analytics-date-field">
        <span>Historical period · past records</span>
        <details ref={dateRangeRef}>
          <summary><CalendarDays size={14} aria-hidden="true" /> <span>{rangeLabel(filters.start_date || analysis?.filters.start, filters.end_date || analysis?.filters.end)}</span><ChevronDown size={13} aria-hidden="true" /></summary>
          <div className="analytics-date-fields">
            <p className="aw-muted">Select the records used to train the model. Future months are chosen in Forecast ahead.</p>
            <label>Training start date<input type="date" max={filters.end_date && filters.end_date < today ? filters.end_date : today} value={filters.start_date} onChange={(event) => update('start_date', event.target.value)} /></label>
            <label>History cutoff date<input type="date" max={today} min={filters.start_date || undefined} value={filters.end_date} onChange={(event) => update('end_date', event.target.value)} /></label>
            <button className="analytics-outline-action" type="button" onClick={() => { dateRangeRef.current.open = false; dateRangeRef.current.querySelector('summary').focus() }}>Done</button>
          </div>
        </details>
      </div>
      <label>Forecast ahead<select value={filters.horizon} onChange={(event) => update('horizon', event.target.value)}>{[1, 2, 3].map((item) => <option key={item} value={item}>{item} month{item === 1 ? '' : 's'}</option>)}</select></label>
      </div>
      <div className="aw-forecast-date-help"><p><strong>History = past records.</strong> Use at least 12 complete months. <strong>Forecast ahead = months to estimate.</strong></p><p>Disease forecasts summarize barangay cases. Purok-level counts are available in Analytics and the Health Map.</p>{analysis?.dataset?.coverage_start && <p>Imported test records: {dateLabel(analysis.dataset.coverage_start)} – {dateLabel(analysis.dataset.coverage_end)}.</p>}{draftPeriod && <p><strong>Forecast output:</strong> {draftPeriod}, after the last complete month in your selected history.</p>}</div>
      <div className="aw-extra-filters" role="group" aria-label="Medicine scope">
      <label>{type === 'disease' ? 'Related medicine category (optional)' : 'Medicine category'}<select value={filters.medicine_category} onChange={(event) => update('medicine_category', event.target.value, { variant: '' })}><option value="">All categories</option>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
      {type !== 'disease' && canPlan && <label>Facility / BHC<select value={filters.facility_id} onChange={(event) => update('facility_id', event.target.value, { variant: '' })}><option value="">All facilities</option>{facilities.map((row) => <option key={row.facility_id} value={row.facility_id}>{row.facility}</option>)}</select></label>}
      {type !== 'disease' && <label>Formulation<select value={filters.variant} onChange={(event) => update('variant', event.target.value)}><option value="">All formulations</option>{variants.map((row) => <option key={row.variant_key} value={row.variant_key}>{variantLabel(row)}</option>)}</select></label>}
      </div>
      <footer className="aw-filter-footer"><span>{pendingFilters ? 'Filters changed. Click Generate forecast to update the result.' : 'Results use the last applied filters.'}</span><div className="aw-header-actions"><button className="aw-button" type="button" disabled={loading} onClick={() => {
        const next = { ...filters, start_date: '', end_date: '' }
        setFilters(next)
        generate(next)
      }}>Use available history</button><button className="aw-button aw-button-primary" type="submit" disabled={loading}><BarChart3 size={16} />{loading ? 'Loading…' : 'Generate forecast'}<ArrowRight size={15} /></button></div></footer>
    </form>
    {loading && <p className="aw-feedback" role="status"><Loader2 className="cho-map-spin" size={16} /> Updating the forecast…</p>}
    {error && <p className="patient-alert" role="alert">{error}</p>}
    {analysis && <>
      <div className="aw-result-heading"><div className="aw-step-heading"><span className="aw-step-number">2</span><div><h2>Read the result</h2><p>{type === 'disease' ? 'Recorded cases and future estimates are shown separately.' : 'Estimated demand and current inventory have different reporting periods.'}</p></div></div><span className="aw-label">{forecastPeriod || tablePeriod + ' requested'}</span></div>
      <div className={`aw-readiness${ready && !isTest ? ' aw-ready' : ''}`} role="status">{ready && !isTest ? <CheckCircle2 size={19} /> : <Info size={19} />}<div><strong>{readinessTitle}</strong><p>{readinessText}</p>{!ready && <a href={`#${methodId}`} className="aw-link">View data requirements and source review <ArrowRight size={13} /></a>}</div></div>
      <div className="aw-result-grid">
        <article className="aw-card">
          <div className="aw-result-stats">{stats.map(([label, value, context, tone]) => <div className={`aw-result-stat${tone ? ' aw-' + tone : ''}`} key={label}><span>{label}</span><strong className={value == null ? 'aw-no-value' : undefined}>{value == null ? 'Unavailable' : typeof value === 'string' ? value : displayNumber(value)}</strong><small>{context}</small></div>)}</div>
          <label className="aw-series-control"><span>{type === 'disease' ? 'Disease and area to display' : 'Medicine and facility to display'}</span><select value={choice ? choiceKey(choice) : ''} disabled={!choices.length} onChange={(event) => setSelected(event.target.value)}>
              {!choices.length && <option value="">No series</option>}
              {choices.map((item) => <option key={choiceKey(item)} value={choiceKey(item)}>{type === 'disease' ? item.disease + ' · ' + item.barangay : variantLabel(item) + ' · ' + item.facility}</option>)}
          </select></label>
          <div className="aw-chart-context"><h3>{title}</h3><p>{[choice?.barangay, type !== 'disease' && choice?.facility].filter(Boolean).join(' · ')}</p></div>
          {series ? <>
            <ForecastChart series={series} unit={type === 'disease' ? 'Cases' : 'Units'} title={title} context={[choice?.barangay, type !== 'disease' && choice?.facility].filter(Boolean).join(' · ')} isTest={isTest} />
            <ForecastEvaluation evaluation={series.evaluation} unit={type === 'disease' ? 'cases' : 'units'} isTest={isTest} isInternalValidation={analysis.is_internal_validation} />
            <footer className="aw-card-footer">
              <span>{latest.length > 1 ? 'Latest recorded: ' + displayNumber(latest[0].actual) + ' → ' + displayNumber(latest[1].actual) : series.observed_months + ' complete months on record'}</span>
              {type === 'disease' && !isTest && onOpenMap && <button className="aw-link" type="button" onClick={() => onOpenMap({ barangay: choice.barangay, diseaseId: String(choice.disease_id) })}><MapPin size={14} /> View area on map</button>}
            </footer>
          </> : <div className="aw-empty-state"><BarChart3 size={28} /><h3>No matching recorded history</h3><p>Try another reporting period, disease or facility.</p></div>}
        </article>
        <aside className="aw-card aw-next-action">
          <span className="aw-overline">What happens next</span><Target size={24} color="#327fb9" aria-hidden="true" />
          <h3>{!choice ? 'Choose a recorded series' : !ready ? 'Review the data before using an estimate' : type === 'disease' ? 'Review the expected case trend' : 'Review the supply recommendation'}</h3>
          <p>{!choice ? 'An estimate needs recorded observations for the selected scope.' : !ready ? 'The history remains visible, but a forecast has not been produced. Check the reason above and the recorded source.' : type === 'disease' ? `The next estimate is ${displayNumber(nextEstimate?.predicted)} cases in ${nextEstimate ? monthLabel(nextEstimate.month) : 'the next month'}. This supports CHO review and does not confirm an outbreak.` : `Estimated demand is ${displayNumber(choice.forecast_total_units)} units over ${tablePeriod}. Review the stock balance and saved pharmacist decision before replenishment.`}</p>
          {choice && <dl className="aw-result-facts">
            <div><dt>Selected area</dt><dd>{type === 'disease' ? choice.barangay : choice.facility}</dd></div>
            <div><dt>Current method</dt><dd>{series?.method || 'Unavailable'}</dd></div>
            <div><dt>{type === 'disease' ? 'Source review' : 'Stock status'}</dt><dd>{type === 'disease' ? <StatusBadge status={choice.source_verified || choice.source_validation_verified ? 'Verified' : 'Pending'}>{isTest ? 'Synthetic test source' : choice.source_validation_verified ? 'Verified for internal validation' : choice.source_verified ? 'Source observations verified' : 'Verification pending'}</StatusBadge> : <StatusBadge status={choice.stock_risk}>{choice.stock_risk_label}</StatusBadge>}</dd></div>
            {type !== 'disease' && <div><dt>Projected shortage</dt><dd>{choice.shortage_date ? dateLabel(choice.shortage_date) : choice.shortage_status === 'none_projected' ? 'None within this forecast period' : 'Not available from this history'}</dd></div>}
          </dl>}
          <a className="aw-button" href={`#${type !== 'disease' ? supplyId : methodId}`}>{type !== 'disease' ? 'View supply details' : 'Understand this estimate'}<ArrowRight size={15} /></a>
        </aside>
      </div>
      {type !== 'disease' && <article id={supplyId} className="aw-card">
        <header className="aw-card-header"><div className="aw-step-heading"><span className="aw-step-number">3</span><div><h2>Review the supply plan</h2><p>Compare the estimate with available stock, then review each facility.</p></div></div>
          <div className="analytics-inline-actions">
            <div className="analytics-risk-legend" aria-label="Stock risk legend">{['adequate', 'low', 'critical'].map((key) => <span key={key}><i className={'legend-' + key} aria-hidden="true" />{riskLabel[key]}</span>)}</div>
            {role === 'pharmacist' && <button className="analytics-outline-action" type="button" disabled={refreshing} onClick={refresh}>{refreshing ? 'Refreshing…' : 'Refresh Stock Alerts'}</button>}
            <StockExportButton rows={tableRows} forecastPeriod={tablePeriod} disabled={loading || Boolean(error)} />
          </div>
        </header>
        {choice && <dl className="aw-calculation">{(type === 'stock' ? [['Target-period demand', choice.forecast_target_demand], ['Net available stock', choice.net_available_stock], ['Suggested restock', choice.suggested_restock]] : [['Baseline usage demand', choice.baseline_demand], ['Disease-related adjustment', choice.additional_demand], ['Total expected demand', choice.forecast_total_units]]).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{displayNumber(value)}{value != null && ' units'}</dd></div>)}</dl>}
        {type === 'stock' && <div className="aw-table-filters"><label>Filter by stock risk<select value={stockRisk} onChange={(event) => setStockRisk(event.target.value)}><option value="">All stock risks</option>{riskOrder.map((key) => <option key={key} value={key}>{riskLabel[key]}</option>)}</select></label></div>}
        {refreshMessage && <p className="aw-feedback" role="status">{refreshMessage}</p>}
        <StockForecastTable rows={tableRows} role={isTest ? 'test' : role} onInventory={isTest ? undefined : onInventory} onSupplyRequests={isTest ? undefined : onSupplyRequests} onUpdated={reload} forecastPeriod={tablePeriod} />
      </article>}
      <article id={methodId} className="aw-card">
        <header className="aw-card-header"><div className="aw-step-heading"><span className="aw-step-number">{type === 'disease' ? '3' : '4'}</span><div><h2>Understand this estimate</h2><p>See the recorded inputs, current calculation method and data requirements.</p></div></div></header>
        <div className="aw-data-health"><span><Database size={14} />{series?.observed_months ?? 0} complete months in the selected series</span><span><CalendarDays size={14} />{rangeLabel(analysis.filters.start, analysis.filters.end)}</span><span><BarChart3 size={14} />{series?.method || 'No method result available'}</span></div>
        <details className="aw-method-details"><summary>Recorded values, method and forecast accuracy</summary>
          {series ? <><p>{series.reason}</p><SeriesData series={series} /></> : <p>No series is available for the selected scope.</p>}
        </details>
        {!!detailRows.length && <details className="aw-method-details"><summary>{type === 'stock' ? 'How the stock recommendation is calculated' : 'How the medicine demand is calculated'}</summary>
          <dl className="analytics-data-grid">{detailRows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{displayNumber(value)}</dd></div>)}</dl>
          <p>Planning settings: {analysis.policy.observation_days} days of usage history · {analysis.policy.lead_time_days} day lead time · {analysis.policy.target_coverage_days} day target coverage · {analysis.policy.safety_stock_units} safety units.</p>
          {choice.historical_cutoff && <p>Stock is a current snapshot. Use today as the cutoff for current supply recommendations.</p>}
          {choice.related_diseases.map((row) => <p key={row.disease_id}>{row.disease} · {row.reason}</p>)}
        </details>}
        <details className="aw-method-details"><summary>Data source and limitations</summary>
          <p>{dataNotice} {analysis.provenance}</p>
          <ul className="panel-limitations">{analysis.limitations.map((item) => <li key={item}>{item}</li>)}</ul>
          {type === 'disease' && choice && <p>{isTest ? 'Synthetic test source. This cannot be verified as a real CHO report.' : choice.source_validation_verified ? choice.source_reference : choice.source_verified ? 'Source evidence verified: ' + choice.source_reference : 'Source verification is pending for this series.'}</p>}
        </details>
        {type === 'disease' && role === 'cho' && !isTest && choice && !choice.source_verified && !choice.source_validation_verified && choice.observed_months > 0 && <SourceReview key={choice.source_fingerprint} choice={choice} analysis={analysis} onUpdated={reload} />}
      </article>
      {type === 'disease' && relatedStock.length > 0 && <details className="aw-technical-tools"><summary>Related medicine supply for {choice.barangay}</summary><div className="aw-card"><StockExportButton rows={relatedStock} forecastPeriod={tablePeriod} disabled={loading || Boolean(error)} /><StockForecastTable rows={relatedStock} role={role} onInventory={onInventory} onSupplyRequests={onSupplyRequests} onUpdated={reload} forecastPeriod={tablePeriod} /></div></details>}
      {!isTest && <details className="aw-technical-tools"><summary>Planning settings and review tools</summary><div className="aw-card">
        {canPlan && <AnalyticsPlanningSettings onSaved={reload} />}
        {type !== 'disease' && choice && <details className="aw-method-details"><summary>Supply request history</summary><p>{choice.request_forecast.reason}</p><SeriesData series={choice.request_forecast} /></details>}
        {type !== 'disease' && canPlan && <DiseaseAssociationEditor medicines={options.medicines} diseaseId={filters.disease_id} />}
        <p className="aw-muted">{role === 'pharmacist' ? 'Medicine' : 'Disease'} forecasts ready: {displayNumber(role === 'pharmacist' ? analysis.summary.medicine_forecasts_ready : analysis.summary.disease_forecasts_ready)} of {displayNumber(role === 'pharmacist' ? analysis.summary.medicine_series : analysis.summary.disease_series)} recorded series.</p>
      </div></details>}
    </>}
  </section>
}
