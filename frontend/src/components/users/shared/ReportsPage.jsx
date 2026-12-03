import StatusBadge from './StatusBadge'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, AlertTriangle, ArrowLeft, BarChart3, Boxes, Download, FileText, Loader2, Pill, Printer, RefreshCw, Send, Stethoscope } from 'lucide-react'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import { fetchAnalyticsOverview, fetchPurokDiseaseMap } from '../../../services/gis'
import { fetchMedicineInventory, fetchMedicineRequestsForBhc, fetchMedicineRequestsForCho, fetchPatientMedicineDistributions } from '../../../services/medicines'
import { fetchPatients } from '../../../services/patients'
import { fetchReferrals } from '../../../services/referrals'
import { availableReports, buildReportRows, buildSummary, reportCapabilities, reportSourceLabels } from '../../../services/reportData'
import { reportDate, sortReportRows } from '../../../services/csvExport'
import { barangayKey, groupReportBarangays } from '../../../services/reportLocations'
import ReportExportDialog from './ReportExportDialog'
import ReportRecordList from './ReportRecordList'
import './ReportsWorkspaceUI.css'

const emptyData = { patients: [], referrals: [], medicineRequests: [], inventory: [], patientDistributions: [], diseaseCases: [], surveillance: null }
const reportIcons = { summary: FileText, referrals: Send, medicineRequests: Pill, inventory: Boxes, distributions: Boxes, patientDistributions: Pill, diseaseCases: BarChart3, outbreaks: Activity }
const categoryIcons = { Clinical: Stethoscope, Medicine: Pill, Monitoring: BarChart3 }
const roleLabels = { cho: 'City Health Office', bhc: 'Barangay Health Center', opd: 'Outpatient Department', pharmacist: 'CHO Pharmacy', doctor: 'Doctor' }

function ReportTable({ report, rows, loading, failed, filtered }) {
  return <div className="reports-table-scroll" role="region" aria-label={`${report.title} records`} tabIndex={0}>
    <table className="reports-data-table">
      <caption>{report.title} · {rows.length.toLocaleString()} {rows.length === 1 ? 'row' : 'rows'}</caption>
      <thead><tr>{report.columns.map((column) => <th scope="col" key={column.key}>{column.label}</th>)}</tr></thead>
      <tbody>{!loading && !failed && rows.map((row, index) => <tr key={index}>{report.columns.map((column) => {
        const value = row[column.key]
        const statusColumn = /status$/i.test(column.key)
        return <td key={column.key}>{value == null || value === '' ? '—' : statusColumn ? <StatusBadge status={value} /> : value}</td>
      })}</tr>)}
        {(loading || failed || !rows.length) && <tr><td colSpan={report.columns.length} className="reports-empty-state">
          {loading ? 'Loading report records…' : failed ? 'This report is unavailable until its data sources load successfully. Use Retry to try again.' : filtered ? 'No records match your search or barangay filter. Reset Filters to show all records.' : 'No recorded data is available for this report. There are no rows to export.'}
        </td></tr>}
      </tbody>
    </table>
  </div>
}

export default function ReportsPage({ role = 'cho' }) {
  const options = useMemo(() => availableReports(role), [role])
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [data, setData] = useState(emptyData)
  const [sourceFailures, setSourceFailures] = useState({})
  const [loading, setLoading] = useState(true)
  const [loadedAt, setLoadedAt] = useState('')
  const [reload, setReload] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [recordQuery, setRecordQuery] = useState('')
  const [recordArea, setRecordArea] = useState('*')
  const recordList = useRef(null)

  useEffect(() => {
    let active = true
    const load = async () => {
      setLoading(true)
      const { clinical, pharmacy, monitoring } = reportCapabilities(role)
      const requests = [
        ...(clinical ? [['patients', fetchPatients], ['referrals', fetchReferrals]] : []),
        ...(pharmacy ? [['medicineRequests', role === 'bhc' ? fetchMedicineRequestsForBhc : fetchMedicineRequestsForCho], ['inventory', () => fetchMedicineInventory(role === 'cho')]] : []),
        ...(monitoring ? [['patientDistributions', fetchPatientMedicineDistributions], ['diseaseCases', async () => {
          const result = await fetchPurokDiseaseMap()
          if (!Array.isArray(result?.features)) throw new Error('Invalid GIS response')
          return result.features
        }], ['surveillance', async () => {
          const result = await fetchAnalyticsOverview()
          if (!Array.isArray(result?.signals)) throw new Error('Invalid surveillance response')
          return result
        }]] : []),
      ]
      const results = await Promise.allSettled(requests.map(([, request]) => request()))
      if (!active) return
      const next = { ...emptyData }, failures = {}
      results.forEach((result, index) => {
        const key = requests[index][0]
        if (result.status === 'fulfilled') next[key] = result.value
        else failures[key] = true
      })
      setData(next)
      setSourceFailures(failures)
      setLoadedAt(reportDate(new Date()))
      setLoading(false)
    }
    load()
    return () => { active = false }
  }, [role, reload])

  const rowsByReport = useMemo(() => buildReportRows(data), [data])
  const summary = useMemo(() => buildSummary(data, role, sourceFailures), [data, role, sourceFailures])
  const definition = options.find((option) => option.id === selectedId)
  const allRows = useMemo(() => sortReportRows(selectedId === 'summary' ? summary.rows : rowsByReport[selectedId] || []), [selectedId, summary.rows, rowsByReport])
  const areas = useMemo(() => groupReportBarangays(allRows), [allRows])
  const filtered = Boolean(recordQuery.trim() || recordArea !== '*')
  const rows = useMemo(() => {
    const words = recordQuery.trim().toLocaleLowerCase('en-PH').split(/\s+/).filter(Boolean)
    return allRows.filter((row) => {
      if (recordArea !== '*' && barangayKey(row.barangay) !== recordArea) return false
      const text = (definition?.columns || []).map(({ key }) => row[key] ?? '').join(' ').toLocaleLowerCase('en-PH')
      return words.every((word) => text.includes(word))
    })
  }, [allRows, definition, recordQuery, recordArea])
  const report = definition ? { ...definition, sources: definition.sources || summary.sources, rows } : null
  const summaryCards = filtered ? summary.cards.filter((card) => rows.some((row) => row.metric === card.label)).map((card) => ({
    ...card, value: card.value == null ? null : rows.filter((row) => row.metric === card.label).reduce((sum, row) => sum + (row.value || 0), 0),
  })) : summary.cards
  const failedSources = report ? report.sources.filter((source) => sourceFailures[source]) : Object.keys(sourceFailures)
  const canExport = report && !loading && !failedSources.length && rows.length > 0
  const visibleOptions = options.filter((option) => (!category || option.category === category)
    && [option.label, option.title, option.description, option.category].join(' ').toLowerCase().includes(query.trim().toLowerCase()))
  const resetRecordScroll = () => { if (recordList.current) recordList.current.scrollTop = 0 }
  const chooseReport = (id) => { setSelectedId(id); setRecordQuery(''); setRecordArea('*'); resetRecordScroll() }

  return <div className={'reports-workspace-ui' + (report && selectedId !== 'summary' ? ' reports-detail-open' : '')}>
    <div className="cho-page-heading"><div><span>{report ? report.category : roleLabels[role] || 'MediCENA'}</span><h1>{report ? report.title : 'Generate Reports'}</h1>
      <p>{report ? report.description : 'Review recorded service data and export categorized CSV reports.'}</p></div>
      <div className="reports-actions">
        {report && <button className="reports-back-button" type="button" onClick={() => chooseReport('')}><ArrowLeft size={16} aria-hidden="true" />Back</button>}
        <button type="button" disabled={loading} onClick={() => { setReload((value) => value + 1) }}><RefreshCw size={16} aria-hidden="true" />{loading ? 'Refreshing…' : 'Refresh'}</button>
        {report && <><button type="button" disabled={!canExport} onClick={() => window.print()}><Printer size={16} aria-hidden="true" />Print</button>
          <button type="button" disabled={!canExport} onClick={() => setExporting(true)}><Download size={16} aria-hidden="true" />Export CSV</button></>}
      </div>
    </div>
    {!loading && failedSources.length > 0 && <div className="reports-source-error" role="alert"><AlertTriangle size={19} aria-hidden="true" />
      <div><strong>Some report data could not be loaded.</strong><p>Unavailable: {failedSources.map((source) => reportSourceLabels[source]).join(', ')}. Reports using other sources remain available.</p></div>
      <button type="button" onClick={() => { setReload((value) => value + 1) }}><RefreshCw size={16} aria-hidden="true" />Retry</button>
    </div>}
    {!report ? <>
      <BHCFilterToolbar placeholder="Search reports…" value={query} onSearch={setQuery} active={Boolean(category)}>
        <label>Category<select value={category} onChange={(event) => setCategory(event.target.value)}><option value="">All categories</option>
          {[...new Set(options.map((option) => option.category))].map((name) => <option key={name}>{name}</option>)}
        </select></label><button type="button" onClick={() => { setCategory(''); setQuery('') }}>Reset Filters</button>
      </BHCFilterToolbar>
      {loading && <p className="reports-loading" role="status"><Loader2 size={17} className="cho-map-spin" aria-hidden="true" />Loading report sources…</p>}
      <section className="reports-picker-grid" aria-label="Available reports">{visibleOptions.map((option) => {
        const Icon = reportIcons[option.id]
        return <button key={option.id} className="reports-picker-card" type="button" onClick={() => chooseReport(option.id)}>
          <Icon size={21} aria-hidden="true" /><small>{option.category}</small><strong>{option.label}</strong><span>{option.description}</span>
        </button>
      })}{!visibleOptions.length && <p>No matching reports. Try another search or category.</p>}</section>
    </> : <section className="reports-page reports-page-detail" aria-label={report.title}>
          <header className="reports-print-header reports-print-only">
            <p className="reports-print-brand">MediCENA · {roleLabels[role] || 'Healthcare Reports'}</p>
            <h1>{report.title}</h1>
            <p>{report.description}</p>
            <dl>
              <div><dt>Category</dt><dd>{report.category}</dd></div>
              <div><dt>Barangay filter</dt><dd>{recordArea === '*' ? 'All available barangays' : areas.find((area) => area.key === recordArea)?.name || 'Unassigned barangay'}</dd></div>
              <div><dt>Search filter</dt><dd>{recordQuery.trim() || 'None'}</dd></div>
              <div><dt>Records</dt><dd>{rows.length.toLocaleString('en-PH')}{filtered ? ` of ${allRows.length.toLocaleString('en-PH')}` : ''}</dd></div>
              <div><dt>Data loaded</dt><dd>{loadedAt || 'Pending'} (Asia/Manila)</dd></div>
            </dl>
          </header>
          <BHCFilterToolbar placeholder="Search report records…" value={recordQuery} onSearch={(value) => { setRecordQuery(value); resetRecordScroll() }} active={recordArea !== '*'}>
            {areas.some((area) => area.key) && <label>Barangay<select aria-label="Filter report barangay" value={recordArea} onChange={(event) => { setRecordArea(event.target.value); resetRecordScroll() }}>
              <option value="*">All barangays</option>{areas.map((area) => <option key={area.key} value={area.key}>{area.name}</option>)}
            </select></label>}
            <button type="button" onClick={() => { setRecordQuery(''); setRecordArea('*'); resetRecordScroll() }}>Reset Filters</button>
          </BHCFilterToolbar>
        {selectedId === 'summary' && <div className="reports-summary-grid">{summaryCards.map((card) => {
          const Icon = categoryIcons[card.category]
          return <article key={card.label}><Icon size={19} aria-hidden="true" /><span>{card.label}</span><strong>{loading ? '…' : card.value == null ? 'Unavailable' : card.value.toLocaleString()}</strong></article>
        })}</div>}
        <section className="reports-records">
          {selectedId === 'summary' && <h3>Totals by category and barangay</h3>}
          <div className="reports-record-meta"><p className="reports-record-count" role="status">{loading ? 'Retrieving records…' : failedSources.length ? 'Records unavailable.'
            : filtered ? 'Showing ' + rows.length.toLocaleString() + ' of ' + allRows.length.toLocaleString() + ' records'
            : rows.length.toLocaleString() + (rows.length === 1 ? ' record' : ' records')}</p>
            <p className="reports-loaded-at">Loaded: {loadedAt || 'Pending'} (Asia/Manila)</p></div>
          <ReportRecordList key={report.id} report={report} rows={rows} loading={loading} failed={failedSources.length > 0} filtered={filtered} listRef={recordList} />
          <div className="reports-print-only"><ReportTable report={report} rows={rows} loading={loading} failed={failedSources.length > 0} filtered={filtered} /></div>
        </section>
        {selectedId === 'summary' && <p className="reports-period-note">Inventory is a current stock snapshot. GIS case totals include stored case records; surveillance signals retain their individual reporting months. Missing or failed sources are not counted as zero.</p>}
        {selectedId === 'outbreaks' && <p className="reports-period-note">Signals require CHO review. Predictions and unusual increases are not automatically confirmed outbreaks.</p>}
    </section>}
    {exporting && report && <ReportExportDialog report={report} onClose={() => setExporting(false)} />}
  </div>
}
