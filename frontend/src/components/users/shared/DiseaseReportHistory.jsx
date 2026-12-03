import StatusBadge from './StatusBadge'
import { useEffect, useState } from 'react'
import { ArrowLeft, CalendarDays, Loader2, MapPin } from 'lucide-react'
import { analyticsError, fetchAnalyticsOverview, fetchDiseases } from '../../../services/gis'
import ForecastChart from './ForecastChart'
import { dateLabel, displayNumber } from './analyticsDisplay'
import { reportingToday } from './forecastDateRange'
import { buildDiseaseBreakdownReport, buildMonthlyDiseaseReport } from '../../../services/reportData'
import ReportExportButton from './ReportExportButton'
import './AnalyticsPlanning.css'
import './AnalyticsWorkspace.css'

const emptyScope = { disease_id: '', barangay: '', purok_fid: '', purok_name: '', end_date: '', test_dataset_id: '', months: '12' }
const monthName = (value) => new Date(`${value.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-PH', { month: 'long', year: 'numeric' })

function isPartialMonth(month, cutoff) {
  if (!cutoff || month.slice(0, 7) !== cutoff.slice(0, 7)) return false
  const date = new Date(`${cutoff.slice(0, 10)}T00:00:00`)
  return date.getDate() !== new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()
}

function observedChange(current, previous, partial) {
  if (partial) return 'Partial month'
  if (current == null || previous == null) return '—'
  const difference = current - previous
  if (difference === 0) return 'No change'
  const count = `${difference > 0 ? '+' : ''}${displayNumber(difference)} cases`
  return previous === 0 ? count : `${count} (${difference > 0 ? '+' : ''}${displayNumber(difference / previous * 100)}%)`
}

export default function DiseaseReportHistory({ role = 'cho', initialFilters, initialView = 'monthly', onFiltersChange, onBack }) {
  const [filters, setFilters] = useState(() => ({ ...emptyScope, ...initialFilters, test_dataset_id: '' }))
  const [view, setView] = useState(initialView)
  const [report, setReport] = useState(null)
  const [diseases, setDiseases] = useState([])
  const [locations, setLocations] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    fetchDiseases().then((items) => { if (active) setDiseases(items) }).catch(() => {})
    return () => { active = false }
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      setError('')
      setReport(null)
      try {
        const result = await fetchAnalyticsOverview({ ...filters, descriptive: '1', detail: role === 'bhc' ? 'purok' : 'barangay' })
        if (!active) return
        setReport(result)
        setLocations((current) => [...new Set([...current, ...(result.barangays || []), result.filters?.barangay].filter(Boolean))].sort())
      } catch (failure) {
        if (active) setError(analyticsError(failure, 'Unable to load the selected disease report history.'))
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    return () => { active = false }
  }, [filters, role])

  const changeFilter = (key, value) => {
    const next = { ...filters, [key]: value }
    setFilters(next)
    onFiltersChange?.(next)
  }
  const activeFilters = { ...filters, end_date: filters.end_date || report?.filters?.end || '' }
  const assignedBarangay = report?.filters?.barangay || filters.barangay || (role === 'bhc' ? 'Assigned barangay' : 'All barangays')
  const selectedPurokName = filters.purok_name || report?.purok_breakdown?.find((row) => String(row.purok_fid) === String(filters.purok_fid))?.purok_name
  const area = role === 'bhc' ? `${selectedPurokName || 'All puroks'} · ${assignedBarangay}` : assignedBarangay
  const diseaseOptions = [...new Map([
    ...(report?.disease_options || []),
    ...(report?.top_diseases || []).map((item) => ({ id: item.disease_id, disease_name: item.disease })),
    ...(filters.test_dataset_id ? [] : diseases),
  ].map((item) => [String(item.id), item])).values()]
  const disease = filters.disease_id ? diseaseOptions.find((item) => String(item.id) === String(filters.disease_id))?.disease_name || 'Selected disease' : 'All diseases'
  const history = report?.monthly_history || []
  const observedMonths = history.filter((row) => row.cases != null).length
  const period = report ? `${dateLabel(report.start)} – ${dateLabel(report.end)}` : 'Selected reporting period'
  const hasObservations = observedMonths > 0 && report?.gis_available
  const records = report?.top_diseases || []

  return <section className="analytics-reference analytics-redesign aw-history" aria-label="Disease report history" aria-busy={loading}>
    <header className="aw-page-header">
      <div><span className="aw-eyebrow">{role === 'bhc' ? 'Barangay Health Center' : 'City Health Office'} · Recorded reports</span><h1>Disease Report History</h1><p>Review monthly case reports for the selected disease, area and reporting period.</p></div>
      <button className="aw-button" type="button" onClick={() => onBack?.(activeFilters)}><ArrowLeft size={16} aria-hidden="true" />Back to Analytics</button>
    </header>
    {filters.test_dataset_id && <p className="aw-test-notice" role="status"><strong>TEST DATA</strong> · {report?.dataset?.name || 'Imported test reports'}. This history is separate from live GIS records.</p>}
    {report?.provenance && <p className="aw-feedback" role="status">{report.provenance}</p>}
    <div className="aw-scope-bar">
      <div className="aw-scope-fields">
        <label>Disease<select value={filters.disease_id} onChange={(event) => changeFilter('disease_id', event.target.value)}><option value="">All diseases</option>{diseaseOptions.map((item) => <option key={item.id} value={item.id}>{item.disease_name}</option>)}</select></label>
        {role === 'cho' ? <label>Barangay<select value={filters.barangay} onChange={(event) => changeFilter('barangay', event.target.value)}><option value="">All barangays</option>{[...new Set([...locations, filters.barangay].filter(Boolean))].map((item) => <option key={item}>{item}</option>)}</select></label> : <div className="aw-history-assigned"><span>Assigned area</span><strong>{area}</strong></div>}
        <label>Reporting period<select value={filters.months} onChange={(event) => changeFilter('months', event.target.value)}>{[6, 12, 36, 60].map((months) => <option key={months} value={String(months)}>{months === 60 ? 'Last 5 years' : `Last ${months} reporting months`}</option>)}</select></label>
        <label>Reporting cutoff<input type="date" max={reportingToday()} value={activeFilters.end_date} onChange={(event) => changeFilter('end_date', event.target.value)} /></label>
      </div>
      <span className="aw-label"><span className="aw-dot" aria-hidden="true" />Historical reports</span>
    </div>
    {loading && <p className="aw-feedback" role="status"><Loader2 className="cho-map-spin" size={16} aria-hidden="true" />Loading the selected report history…</p>}
    {error && <p className="patient-alert" role="alert">{error}</p>}
    {report && !report.gis_available && <p className="patient-alert" role="alert">GIS reports are currently unavailable. Case totals have not been estimated.</p>}
    <article className="aw-card">
      <header className="aw-card-header">
        <div><span className="aw-overline">Recorded cases</span><h2>Monthly disease reports</h2><p>{disease} · {area}</p></div>
        <span className="aw-label">{report?.reported_cases == null ? 'No case total available' : `${displayNumber(report.reported_cases)} recorded cases`}</span>
      </header>
      <div className="aw-history-context"><span><CalendarDays size={14} aria-hidden="true" />{period}</span><span><MapPin size={14} aria-hidden="true" />{area}</span>{report && <span>{observedMonths} of {history.length} months have recorded reports</span>}</div>
      {hasObservations ? <ForecastChart reported title="Monthly disease reports" context={`${disease} · ${area} · ${period}`} isTest={Boolean(filters.test_dataset_id)} series={{ history: history.map((row) => ({ month: row.month, actual: row.cases })), forecasts: [] }} /> : <div className="aw-empty-state"><CalendarDays size={28} aria-hidden="true" /><h3>{loading ? 'Loading monthly reports' : 'No recorded monthly reports'}</h3><p>{loading ? 'Retrieving records for the selected scope.' : 'Choose another cutoff, disease or area. Missing reports are not treated as zero cases.'}</p></div>}
      <footer className="aw-card-footer"><span>Historical case reports only. Estimates and stock planning are available on the Predictive page.</span>{report && isPartialMonth(report.end, report.end) && <span>Last month is partial through {dateLabel(report.end)}.</span>}</footer>
    </article>
    <article className="aw-card aw-history-records">
      <header className="aw-card-header"><div><h2>Report records</h2><p>These totals use the same filters as the chart above.</p></div>
        <ReportExportButton className="aw-button" disabled={loading || Boolean(error) || !report?.gis_available || !hasObservations}
          report={view === 'monthly' ? buildMonthlyDiseaseReport(report, filters, disease) : buildDiseaseBreakdownReport(report, Boolean(filters.test_dataset_id), role === 'bhc')} />
      </header>
      <div className="aw-view-bar"><div className="aw-tabs" role="group" aria-label="Report breakdown">
        <button type="button" aria-pressed={view === 'monthly'} aria-controls="disease-history-records" onClick={() => setView('monthly')}>By month</button>
        <button type="button" aria-pressed={view === 'diseases'} aria-controls="disease-history-records" onClick={() => setView('diseases')}>By disease</button>
      </div></div>
      <div id="disease-history-records" className="analytics-table-scroll" tabIndex={0} role="region" aria-label={view === 'monthly' ? 'Monthly disease report records' : 'Recorded totals by disease'}>
        {view === 'monthly' ? <table className="aw-table aw-history-table"><thead><tr><th scope="col">Month</th><th scope="col">Recorded cases</th><th scope="col">Change from previous month</th><th scope="col">Report status</th></tr></thead><tbody>
          {history.map((row, index) => {
            const partial = isPartialMonth(row.month, report.end)
            return <tr key={row.month}><td>{monthName(row.month)}</td><td>{row.cases == null ? 'Not reported' : displayNumber(row.cases)}</td><td>{observedChange(row.cases, history[index - 1]?.cases, partial)}</td><td><StatusBadge status={row.cases == null ? 'Missing report' : partial ? 'Partial month' : 'Recorded'} /></td></tr>
          })}
          {!history.length && <tr><td colSpan={4}>{loading ? 'Loading report records…' : 'No monthly records available for this selection.'}</td></tr>}
        </tbody></table> : <table className="aw-table aw-history-disease-table"><thead><tr><th scope="col">Disease</th><th scope="col">Recorded cases</th><th scope="col">Share of recorded total</th></tr></thead><tbody>
          {records.map((row) => <tr key={row.disease_id}><td><strong>{row.disease}</strong></td><td>{displayNumber(row.cases)}</td><td>{report.reported_cases > 0 ? `${displayNumber(row.cases / report.reported_cases * 100)}%` : '—'}</td></tr>)}
          {!records.length && <tr><td colSpan={3}>{loading ? 'Loading disease totals…' : 'No disease totals available for this selection.'}</td></tr>}
        </tbody></table>}
      </div>
      <p className="aw-history-note">A missing report means the count is unknown. A recorded zero remains zero. Partial months are not compared with complete months.</p>
    </article>
  </section>
}
