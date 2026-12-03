import StatusBadge from './StatusBadge'
import { useEffect, useState } from 'react'
import { Activity, ArrowRight, CalendarDays, ChevronRight, ClipboardPlus, Info, Loader2, MapPin, PackageCheck, RefreshCw, ShieldAlert, SlidersHorizontal, TableProperties } from 'lucide-react'
import { analyticsError, fetchAnalyticsOverview, fetchDiseases, fetchPuroks } from '../../../services/gis'
import ForecastChart from './ForecastChart'
import SurveillanceReviewQueue from './SurveillanceReviewQueue'
import { dateLabel, displayNumber } from './analyticsDisplay'
import { reportingToday } from './forecastDateRange'
import { buildDiseaseBreakdownReport } from '../../../services/reportData'
import ReportExportButton from './ReportExportButton'
import './AnalyticsWorkspace.css'
import './DescriptiveAnalytics.css'

const initialScope = { barangay: '', purok_fid: '', disease_id: '', end_date: '', test_dataset_id: '', months: '12' }
const monthLabel = (value, full = false) => value ? new Date(`${value.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-PH', { month: full ? 'long' : 'short', year: 'numeric' }) : '—'
const partialMonth = (cutoff) => cutoff && Number(cutoff.slice(8, 10)) !== new Date(Number(cutoff.slice(0, 4)), Number(cutoff.slice(5, 7)), 0).getDate()
const percent = (value) => Number(value).toLocaleString('en-PH', { maximumFractionDigits: 1 })

function monthlyChange(current, previous, partial) {
  if (partial) return 'Partial month · comparison withheld'
  if (current == null || previous == null) return 'Previous-month comparison unavailable'
  const difference = current - previous
  if (!difference) return 'No change from the previous month'
  return previous > 0 ? `${difference > 0 ? '+' : ''}${percent(difference / previous * 100)}% vs. previous month` : `${difference > 0 ? '+' : ''}${displayNumber(difference)} cases · previous month was zero`
}

function CaseBars({ rows, onSelect, selected, labelKey, emptyMessage }) {
  const maximum = Math.max(1, ...rows.map((row) => row.cases))
  const valueFor = (row) => labelKey === 'barangay' ? row.barangay : labelKey === 'purok_name' ? row.purok_fid : row.disease_id
  const filterName = labelKey === 'barangay' ? 'barangay' : labelKey === 'purok_name' ? 'purok' : 'disease'
  return rows.length ? <ol className="aw-case-bars" aria-label="Recorded case counts">{rows.map((row) => <li key={row[labelKey]}>
    <button type="button" aria-pressed={String(selected) === String(valueFor(row))} onClick={() => onSelect(row)} aria-label={`${row[labelKey]}: ${displayNumber(row.cases)} recorded cases. Filter to this ${filterName}.`}>
      <span className="aw-case-bar-label">{row[labelKey]}</span><span className="aw-case-bar-track" aria-hidden="true"><i style={{ width: `${row.cases / maximum * 100}%` }} /></span><strong>{displayNumber(row.cases)}</strong>
    </button>
  </li>)}</ol> : <p className="aw-empty">{emptyMessage}</p>
}

function ActivityStatusCard({ title, description, data, emptyLabel = 'No activity in this reporting period.' }) {
  const rows = data?.by_status || []
  return <article className="aw-card aw-bhc-activity-card">
    <header className="aw-card-header"><div><span className="aw-overline">Barangay services</span><h2>{title}</h2><p>{description}</p></div><span className="aw-label">{displayNumber(data?.total)} total</span></header>
    <div className="analytics-table-scroll" role="region" aria-label={`${title} by status`} tabIndex={0}><table className="aw-table"><thead><tr><th scope="col">Status</th><th scope="col">Requests</th></tr></thead><tbody>{rows.map((row) => <tr key={row.status}><td><StatusBadge status={row.status}>{row.label}</StatusBadge></td><td>{displayNumber(row.count)}</td></tr>)}{!rows.length && <tr><td colSpan={2}>{data ? emptyLabel : 'Loading activity…'}</td></tr>}</tbody></table></div>
  </article>
}

export default function AnalyticsOverview({ role = 'cho', onOpenForecast: requestForecast, onOpenMap, onOpenDetail, initialFilters, onFiltersChange }) {
  const isBhc = role === 'bhc'
  const [filters, setFilters] = useState(() => ({ ...initialScope, ...initialFilters, test_dataset_id: '' }))
  const [draft, setDraft] = useState(filters)
  const [data, setData] = useState(null)
  const [diseases, setDiseases] = useState([])
  const [locations, setLocations] = useState([])
  const [puroks, setPuroks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [revision, setRevision] = useState(0)
  const [showMonthly, setShowMonthly] = useState(false)
  useEffect(() => {
    let active = true
    fetchDiseases().then((rows) => { if (active) setDiseases(rows) }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => {
    let active = true
    fetchAnalyticsOverview({ ...filters, descriptive: '1', detail: isBhc ? 'purok' : 'barangay' }).then((result) => {
      if (!active) return
      setData(result)
      setLocations(result.barangays || [])
      if (isBhc && result.filters?.barangay) setDraft((current) => ({ ...current, barangay: result.filters.barangay, purok_fid: String(result.filters.purok_fid || '') }))
    }).catch((failure) => { if (active) setError(analyticsError(failure, 'Unable to load recorded disease reports.')) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [filters, revision, isBhc])
  const apply = (next) => {
    if (isBhc && data?.filters?.barangay) next = { ...next, barangay: data.filters.barangay }
    setLoading(true)
    setError('')
    setData(null)
    setDraft(next)
    setFilters(next)
    onFiltersChange?.(next)
  }
  const reload = () => { setLoading(true); setError(''); setData(null); setRevision((value) => value + 1) }
  const isTest = Boolean(filters.test_dataset_id)
  const options = [...new Map([...(data?.disease_options || []), ...(isTest ? [] : diseases)].map((row) => [String(row.id), row])).values()]
  const history = data?.monthly_history || []
  const total = data?.reported_cases
  const areas = (isBhc ? data?.purok_breakdown : data?.barangay_breakdown) || []
  const diseaseRows = data?.top_diseases || []
  const breakdown = (isBhc ? data?.disease_purok_breakdown : data?.disease_barangay_breakdown) || []
  const latest = history.at(-1)
  const previous = history.at(-2)
  const top = diseaseRows[0]
  const end = filters.end_date || data?.filters?.end || ''
  const isPartial = partialMonth(end)
  const hasReports = history.some((row) => row.cases != null)
  const disease = options.find((row) => String(row.id) === String(filters.disease_id))?.disease_name || (filters.disease_id ? 'Selected disease' : 'All diseases')
  const period = data ? `${monthLabel(data.start)} – ${monthLabel(data.end)}` : 'Selected reporting period'
  const scopedBarangay = isBhc ? (data?.filters?.barangay || data?.bhc_activity?.barangay || filters.barangay) : filters.barangay
  const selectedPurokId = isBhc ? String(filters.purok_fid || '') : ''
  const selectedPurok = puroks.find((row) => String(row.fid) === selectedPurokId)
  const localScopeLabel = selectedPurok?.purok_name || scopedBarangay
  const activeScope = { ...filters, barangay: scopedBarangay, end_date: end, ...(isBhc ? { purok_name: selectedPurok?.purok_name || '' } : {}) }
  const onOpenForecast = requestForecast ? (analysis, scope) => requestForecast(analysis, {
    ...scope, start_date: [data?.filters?.start, data?.first_complete_history_month].filter(Boolean).sort().at(-1) || '', purok_fid: '', purok_name: '',
  }) : undefined
  const pending = Object.keys(initialScope).some((key) => String(draft[key]) !== String(isBhc && key === 'barangay' ? scopedBarangay : filters[key]))
  const choMetrics = [
    ['Recorded cases', displayNumber(total), 'Within the selected reporting period', ClipboardPlus],
    ['Barangays with reports', data?.gis_available ? displayNumber(areas.length) : '—', 'Areas represented in the selected records', MapPin],
    ['Most reported disease', top?.disease || '—', top ? `${displayNumber(top.cases)} cases${total > 0 ? ` · ${percent(top.cases / total * 100)}% of total` : ''}` : 'No disease reports in this selection', Activity],
    ['Latest reporting month', displayNumber(latest?.cases), latest ? `${monthLabel(latest.month)} · ${monthlyChange(latest.cases, previous?.cases, isPartial)}` : 'No recorded monthly reports', CalendarDays],
  ]
  const bhcActivity = data?.bhc_activity
  const medicineRequestTotal = Number(bhcActivity?.medicine_requests?.total || 0) + Number(bhcActivity?.supply_requests?.total || 0)
  const metrics = isBhc ? [
    choMetrics[0],
    ['Referrals', displayNumber(bhcActivity?.referrals?.total), 'Created by this BHC in the selected period', ArrowRight],
    ['Medicine requests', displayNumber(bhcActivity ? medicineRequestTotal : null), 'Patient and BHC supply requests', PackageCheck],
    choMetrics[2],
  ] : choMetrics
  const activityMonths = (bhcActivity?.referrals?.monthly || []).map((referral, index) => ({
    month: referral.month,
    referrals: referral.count,
    medicine_requests: bhcActivity?.medicine_requests?.monthly?.[index]?.count || 0,
    supply_requests: bhcActivity?.supply_requests?.monthly?.[index]?.count || 0,
    pharmacy_referrals: bhcActivity?.pharmacy_referrals?.monthly?.[index]?.count || 0,
  }))
  useEffect(() => {
    if (!isBhc || !scopedBarangay) return undefined
    let active = true
    fetchPuroks(scopedBarangay).then((rows) => {
      if (active) setPuroks(Array.isArray(rows) ? rows : [])
    }).catch(() => {
      if (active) setPuroks([])
    })
    return () => { active = false }
  }, [isBhc, scopedBarangay])
  return <section className={`analytics-reference analytics-redesign aw-descriptive${isBhc ? ' aw-bhc-analytics' : ''}`} aria-label={isBhc ? 'Barangay Outbreak Analytics' : 'Outbreak Analytics'} aria-busy={loading}>
    <header className="aw-page-header"><div><span className="aw-eyebrow">{isBhc ? `Barangay Health Center · ${scopedBarangay || 'Assigned barangay'}` : 'City Health Office · Descriptive Analytics'}</span><h1>{isBhc ? 'Barangay Outbreak Analytics' : 'Outbreak Analytics'}</h1><p>{isBhc ? 'Review disease reports and BHC service activity for your assigned barangay.' : 'Compare recorded disease cases by barangay, disease and month.'}</p></div><div className="aw-header-actions">{!isBhc && <a className="aw-button" href="#cho-surveillance-queue"><ShieldAlert size={16} />Disease Alerts</a>}{!isTest && onOpenMap && <button type="button" className="aw-button" onClick={() => onOpenMap({ barangay: scopedBarangay, diseaseId: filters.disease_id })}><MapPin size={16} />Health Map</button>}{onOpenForecast && <button type="button" className="aw-button aw-button-primary" onClick={() => onOpenForecast('disease', activeScope)}>Predictive Analytics<ArrowRight size={16} /></button>}</div></header>
    {data?.provenance?.includes('internal validation') && <p className="aw-feedback" role="status">{data.provenance}</p>}
    <form className="aw-scope-bar aw-descriptive-filters" onSubmit={(event) => { event.preventDefault(); apply({ ...draft, end_date: draft.end_date || end }) }}>
      <div className="aw-scope-fields">
        <label>Disease<select value={draft.disease_id} onChange={(event) => setDraft({ ...draft, disease_id: event.target.value })}><option value="">All diseases</option>{options.map((row) => <option key={row.id} value={row.id}>{row.disease_name}</option>)}</select></label>
        {isBhc ? <label>Purok<select value={draft.purok_fid || ''} onChange={(event) => setDraft({ ...draft, purok_fid: event.target.value })}><option value="">All puroks in {scopedBarangay || 'your barangay'}</option>{puroks.map((row) => <option key={row.fid} value={row.fid}>{row.purok_name}</option>)}</select></label> : <label>Barangay<select value={draft.barangay} onChange={(event) => setDraft({ ...draft, barangay: event.target.value })}><option value="">All barangays</option>{[...new Set([...locations, draft.barangay].filter(Boolean))].map((area) => <option key={area}>{area}</option>)}</select></label>}
        <label>Reporting period<select value={draft.months} onChange={(event) => setDraft({ ...draft, months: event.target.value })}><option value="6">Last 6 reporting months</option><option value="12">Last 12 reporting months</option><option value="36">Last 36 reporting months</option><option value="60">Last 5 years</option></select></label>
        <label>Reporting cutoff<input type="date" max={reportingToday()} value={draft.end_date || end} onChange={(event) => setDraft({ ...draft, end_date: event.target.value })} required /></label>
      </div><button type="submit" className="aw-button aw-button-primary" disabled={loading}><SlidersHorizontal size={15} />Apply filters</button>
    </form>
    <div className="aw-descriptive-scope" aria-live="polite"><span>{disease} · {isBhc ? (localScopeLabel || 'Assigned barangay') : (scopedBarangay || 'All barangays')}</span><span><CalendarDays size={14} />{period}</span><button type="button" className="aw-link" disabled={loading} onClick={reload}><RefreshCw size={14} />Refresh reports</button></div>
    {pending && <p className="aw-feedback" role="status">Filters changed. Select Apply filters to update all results.</p>}
    {loading && <p className="aw-feedback" role="status"><Loader2 className="cho-map-spin" size={16} />Loading recorded case reports…</p>}
    {error && <p className="patient-alert" role="alert">{error}</p>}
    {data && !data.gis_available && <p className="patient-alert" role="alert">GIS reports are unavailable. Recorded case counts have not been estimated.</p>}
    <div className="aw-metrics">{metrics.map(([label, value, context, Icon]) => <article className="aw-metric" key={label}><span className="aw-metric-top"><span>{label}</span><Icon size={18} aria-hidden="true" /></span><strong className={label === 'Most reported disease' ? 'aw-disease-metric' : undefined}>{value}</strong><small>{context}</small></article>)}</div>
    <div className="aw-descriptive-grid">
      <article className="aw-card aw-descriptive-locations"><header className="aw-card-header"><div><span className="aw-overline">Where were cases recorded?</span><h2>{isBhc ? `Cases in ${localScopeLabel || 'your barangay'}` : 'Barangay case comparison'}</h2><p>{isBhc ? 'Purok selection filters disease case reports and referrals. Medicine request totals are barangay-wide because those records do not store a purok.' : 'Recorded case totals in the selected period. Select a barangay to filter the report.'}</p></div><span className="aw-label">{displayNumber(total)} recorded cases</span></header>
        <CaseBars rows={areas} labelKey={isBhc ? 'purok_name' : 'barangay'} selected={isBhc ? filters.purok_fid : scopedBarangay} onSelect={(row) => apply(isBhc ? { ...filters, purok_fid: String(row.purok_fid) } : { ...filters, barangay: row.barangay })} emptyMessage={loading ? 'Loading location totals…' : 'No recorded location totals for this selection.'} />
        {isBhc && filters.purok_fid && <footer className="aw-card-footer"><button type="button" className="aw-link" onClick={() => apply({ ...filters, purok_fid: '' })}>Show all puroks<ChevronRight size={15} /></button></footer>}
        {!isBhc && filters.barangay && <footer className="aw-card-footer"><button type="button" className="aw-link" onClick={() => apply({ ...filters, barangay: '' })}>Show all barangays<ChevronRight size={15} /></button></footer>}
      </article>
      <article className="aw-card aw-descriptive-trend"><header className="aw-card-header"><div><span className="aw-overline">How did cases change?</span><h2>Recorded cases over time</h2><p>{disease} · {isBhc ? localScopeLabel : (scopedBarangay || 'All barangays')}</p></div></header>
        {hasReports ? <ForecastChart reported title="Recorded cases over time" context={`${disease} · ${isBhc ? localScopeLabel : (scopedBarangay || 'All barangays')} · ${period}`} isTest={isTest} series={{ history: history.map((row) => ({ month: row.month, actual: row.cases })), forecasts: [] }} /> : <div className="aw-empty-state"><CalendarDays size={28} /><h3>{loading ? 'Loading monthly reports' : 'No monthly reports in this selection'}</h3><p>Missing reports are unknown counts. Recorded zeroes remain zero.</p></div>}
        {onOpenDetail && <footer className="aw-card-footer"><button type="button" className="aw-link" onClick={() => onOpenDetail('trend', activeScope)}>View report history<ChevronRight size={15} /></button>{isPartial && <span>Last month is partial through {dateLabel(end)}.</span>}</footer>}
      </article>
      <article className="aw-card aw-descriptive-diseases"><header className="aw-card-header"><div><span className="aw-overline">What was reported?</span><h2>Cases by disease</h2><p>Recorded counts in the same reporting period.</p></div></header><CaseBars rows={diseaseRows} labelKey="disease" selected={filters.disease_id} onSelect={(row) => apply({ ...filters, disease_id: String(row.disease_id) })} emptyMessage={loading ? 'Loading disease totals…' : 'No recorded disease totals for this selection.'} />{filters.disease_id && <footer className="aw-card-footer"><button type="button" className="aw-link" onClick={() => apply({ ...filters, disease_id: '' })}>Show all diseases<ChevronRight size={15} /></button></footer>}</article>
      <article className="aw-card aw-descriptive-records"><header className="aw-card-header"><div><span className="aw-overline">Review the recorded totals</span><h2>Disease and barangay breakdown</h2><p>Counts and shares use the same filters as the charts.</p></div><div className="aw-header-actions">
        <ReportExportButton className="aw-button aw-button-small" report={buildDiseaseBreakdownReport(data, isTest, isBhc)} disabled={loading || Boolean(error) || !data?.gis_available} />
        <button type="button" className="aw-button aw-button-small" onClick={() => setShowMonthly(!showMonthly)} aria-expanded={showMonthly} aria-controls="descriptive-monthly-records"><TableProperties size={15} />{showMonthly ? 'Hide monthly records' : 'Monthly records'}</button>
      </div></header>
        <div className="analytics-table-scroll" role="region" aria-label={`Disease and ${isBhc ? 'purok' : 'barangay'} breakdown`} tabIndex={0}><table className="aw-table"><thead><tr>{['Disease', isBhc ? 'Purok' : 'Barangay', 'Recorded cases', 'Share of total', 'Latest month'].map((label) => <th scope="col" key={label}>{label}</th>)}</tr></thead><tbody>{breakdown.map((row) => <tr key={`${row.disease_id}-${isBhc ? row.purok_fid : row.barangay}`}><td><strong>{row.disease}</strong></td><td>{isBhc ? row.purok_name : row.barangay}</td><td>{displayNumber(row.cases)}</td><td>{total > 0 ? `${percent(row.cases / total * 100)}%` : '—'}</td><td>{row.latest_cases == null ? 'Not reported' : displayNumber(row.latest_cases)}</td></tr>)}{!breakdown.length && <tr><td colSpan={5}>{loading ? 'Loading report records…' : `No recorded disease and ${isBhc ? 'purok' : 'barangay'} totals for this selection.`}</td></tr>}</tbody></table></div>
        {showMonthly && <section id="descriptive-monthly-records" className="aw-descriptive-monthly"><h3>Monthly report totals</h3><div className="analytics-table-scroll" role="region" aria-label="Monthly recorded case totals" tabIndex={0}><table className="aw-table"><thead><tr><th scope="col">Reporting month</th><th scope="col">Recorded cases</th><th scope="col">Change vs. previous month</th></tr></thead><tbody>{history.map((row, index) => <tr key={row.month}><td>{monthLabel(row.month, true)}</td><td>{row.cases == null ? 'Not reported' : displayNumber(row.cases)}</td><td>{monthlyChange(row.cases, history[index - 1]?.cases, isPartial && index === history.length - 1)}</td></tr>)}{!history.length && <tr><td colSpan={3}>No monthly records available.</td></tr>}</tbody></table></div></section>}
      </article>
    </div>
    {isBhc && <section className="aw-bhc-activity" aria-label="Barangay referrals and medicine requests"><header className="aw-bhc-activity-heading"><div><span className="aw-overline">Local service activity</span><h2>Referrals and medicine requests</h2><p>Counts are limited to this BHC and patients recorded in {scopedBarangay || 'your assigned barangay'}. Purok selection filters referrals; medicine requests remain barangay-wide because their records do not store a purok.</p></div></header>
      <div className="aw-bhc-activity-grid"><ActivityStatusCard title="Referrals" description="Referrals submitted by this health center." data={bhcActivity?.referrals} /><ActivityStatusCard title="Patient medicine requests" description="Requests handled at this health center." data={bhcActivity?.medicine_requests} /><ActivityStatusCard title="BHC supply requests" description="Facility medicine requests sent to CHO." data={bhcActivity?.supply_requests} /><ActivityStatusCard title="Medicine lines sent to CHO Pharmacy" description="Patient request items referred for pharmacy processing." data={bhcActivity?.pharmacy_referrals} /></div>
      <article className="aw-card aw-bhc-monthly"><header className="aw-card-header"><div><span className="aw-overline">Activity over time</span><h2>Monthly referrals and medicine requests</h2><p>Counts follow the selected reporting period.</p></div></header><div className="analytics-table-scroll" role="region" aria-label="Monthly BHC service activity" tabIndex={0}><table className="aw-table"><thead><tr><th scope="col">Month</th><th scope="col">Referrals</th><th scope="col">Patient medicine requests</th><th scope="col">BHC supply requests</th><th scope="col">CHO Pharmacy medicine lines</th></tr></thead><tbody>{activityMonths.map((row) => <tr key={row.month}><td>{monthLabel(row.month, true)}</td><td>{displayNumber(row.referrals)}</td><td>{displayNumber(row.medicine_requests)}</td><td>{displayNumber(row.supply_requests)}</td><td>{displayNumber(row.pharmacy_referrals)}</td></tr>)}{!activityMonths.length && <tr><td colSpan={5}>{loading ? 'Loading BHC activity…' : 'No local service activity in this period.'}</td></tr>}</tbody></table></div></article>
    </section>}
    {!isBhc && <div id="cho-surveillance-queue" className="aw-surveillance-section"><SurveillanceReviewQueue filters={activeScope} onOpenMap={onOpenMap} /></div>}
    <footer className="aw-descriptive-note"><Info size={15} aria-hidden="true" /><span>{isTest ? 'Synthetic test reports' : 'Stored GIS case reports'} · Counts are case reports, not unique patients. A high recorded count does not establish a confirmed outbreak.</span></footer>
  </section>
}
