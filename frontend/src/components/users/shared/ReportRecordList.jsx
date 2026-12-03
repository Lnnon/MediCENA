import { useEffect, useId, useRef, useState } from 'react'
import { Eye, FileText, Loader2, X } from 'lucide-react'
import BHCListHeader from '../bhc/BHCListHeader'
import StatusBadge from './StatusBadge'
import './ReportRecordList.css'

const layouts = {
  referrals: [
    { label: 'Patient', fields: ['patient', 'reference'] },
    { label: 'BHC / Barangay', fields: ['source', 'barangay'] },
    { label: 'Specialty / Doctor', fields: ['specialty', 'doctor'] },
    { label: 'Date / Status', fields: [{ key: 'date', date: true }, 'status'] },
  ],
  medicineRequests: [
    { label: 'Request', fields: ['reference', 'requestType', 'patient'] },
    { label: 'Medicine', fields: ['medicine', ['dosage', 'form'], { key: 'quantity', label: 'Qty', suffix: 'units' }] },
    { label: 'Facility / Barangay', fields: ['facility', 'barangay'] },
    { label: 'Date / Status', fields: [{ key: 'date', date: true }, 'status'] },
  ],
  inventory: [
    { label: 'Medicine', fields: ['medicine', ['dosage', 'form'], 'reference'] },
    { label: 'Facility / Barangay', fields: ['facility', 'barangay'] },
    { label: 'Available Stock', fields: [{ key: 'quantity', suffix: 'units' }, { key: 'issued', label: 'Issued', date: true }] },
    { label: 'Expiry', fields: [{ key: 'expiry', date: true }] },
  ],
  distributions: [
    { label: 'Medicine', fields: ['medicine', ['dosage', 'form'], { key: 'quantity', label: 'Qty', suffix: 'units' }] },
    { label: 'Receiving BHC', fields: ['facility', 'barangay'] },
    { label: 'Dispatch / Receipt', fields: [{ key: 'dispatched', label: 'Sent', date: true }, { key: 'received', label: 'Received', date: true }, 'reference'] },
    { label: 'Status', fields: ['status'] },
  ],
  patientDistributions: [
    { label: 'Patient', fields: ['patient', 'reference'] },
    { label: 'Medicine', fields: ['medicine', ['dosage', 'form'], { key: 'quantity', label: 'Qty', suffix: 'units' }] },
    { label: 'Facility / Barangay', fields: ['facility', 'barangay'] },
    { label: 'Dispensed', fields: [{ key: 'date', date: true }, 'distributedBy'] },
  ],
  diseaseCases: [
    { label: 'Barangay', fields: ['barangay'] },
    { label: 'Purok', fields: ['purok'] },
    { label: 'Recorded Cases', fields: ['cases'] },
    { label: 'Reporting Scope', fields: ['period'] },
  ],
  outbreaks: [
    { label: 'Disease / Signal', fields: ['disease', 'reference'] },
    { label: 'Barangay / Period', fields: ['barangay', { key: 'period', date: true }] },
    { label: 'Evidence', fields: [{ key: 'cases', label: 'Cases' }, { key: 'baseline', label: 'Baseline' }, { key: 'change', label: 'Change', suffix: '%' }] },
    { label: 'CHO Review', fields: ['status', { key: 'detected', label: 'Detected', date: true }] },
  ],
  summary: [
    { label: 'Metric', fields: ['metric', 'metricCategory'] },
    { label: 'Barangay', fields: ['barangay'] },
    { label: 'Recorded Total', fields: ['value'] },
    { label: 'Data Status', fields: ['dataStatus'] },
  ],
}
const hasValue = (value) => value !== null && value !== undefined && value !== ''
const display = (value) => typeof value === 'number' ? value.toLocaleString('en-PH', { maximumFractionDigits: 6 }) : String(value)
const dateFormat = new Intl.DateTimeFormat('en-PH', { timeZone: 'UTC', month: 'short', day: 'numeric', year: 'numeric' })
const displayDate = (value) => {
  const date = /^\d{4}-\d{2}-\d{2}/.exec(String(value))?.[0]
  const parsed = date ? new Date(date + 'T00:00:00Z') : null
  return parsed && !Number.isNaN(parsed.getTime()) ? dateFormat.format(parsed) : display(value)
}

function RecordCell({ row, fields }) {
  return fields.map((entry, index) => {
    const field = typeof entry === 'string' || Array.isArray(entry) ? { key: entry } : entry
    const value = Array.isArray(field.key) ? field.key.map((key) => row[key]).filter(hasValue).join(' · ') : row[field.key]
    if (!hasValue(value) && index > 0) return null
    if (/status$/i.test(field.key) && hasValue(value)) return <StatusBadge key={index} status={value} />
    const Element = index === 0 ? 'strong' : 'span'
    return <Element key={index} className="reports-record-value" title={hasValue(value) ? display(value) : undefined}>
      {field.label && <span className="reports-record-field-label">{field.label}: </span>}
      {hasValue(value) ? field.date ? displayDate(value) : display(value) : '—'}{hasValue(value) && field.suffix ? ' ' + field.suffix : ''}
    </Element>
  })
}

function RecordDetails({ report, row, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => { element.close(); previousFocus?.focus() }
  }, [])
  return <dialog ref={dialog} className="mc-modal mc-modal-workflow reports-record-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="mc-modal-header"><div><span>{report.title}</span><h2 id={titleId}>{row.patient || row.medicine || row.disease || row.reference || 'Report Details'}</h2></div>
      <button className="mc-modal-close" type="button" aria-label="Close report details" onClick={onClose}><X size={18} aria-hidden="true" /></button></header>
    <div className="mc-modal-scroll reports-record-detail-body"><dl>{report.columns.map(({ key, label }) => <div key={key}><dt>{label}</dt>
      <dd>{!hasValue(row[key]) ? '—' : /status$/i.test(key) ? <StatusBadge status={row[key]} /> : display(row[key])}</dd></div>)}</dl></div>
    <footer className="mc-modal-actions"><button className="mc-modal-button mc-modal-secondary" type="button" onClick={onClose}>Close</button></footer>
  </dialog>
}

export default function ReportRecordList({ report, rows, loading, failed, filtered, listRef }) {
  const [selected, setSelected] = useState(null)
  const columns = layouts[report.id] || report.columns.map(({ key, label }) => ({ label, fields: [key] }))
  const showDetails = !['summary', 'diseaseCases'].includes(report.id)
  const headings = [...columns.map(({ label }) => label), ...(showDetails ? ['Details'] : [])]
  return <>
    <div ref={listRef} className="reports-record-list-scroll" role="region" aria-label={report.title + ' records'} tabIndex={0} aria-busy={loading}>
      <div className="reports-record-table" role="table" aria-label={report.title} data-columns={headings.length} data-report={report.id}>
        <BHCListHeader columns={headings} />
        {!loading && !failed && rows.map((row, index) => <article key={index} className={'reports-record-row' + (showDetails ? ' has-details' : '')} role="row">
          {columns.map((column) => <div key={column.label} className="reports-record-cell" role="cell"><span className="reports-record-mobile-label">{column.label}</span><RecordCell row={row} fields={column.fields} /></div>)}
          {showDetails && <div className="reports-record-actions" role="cell"><button type="button" aria-haspopup="dialog" className="reports-record-view"
            aria-label={'View report details for ' + (row.reference || row.patient || row.medicine || row.disease || index + 1)} onClick={() => setSelected(row)}><Eye size={14} aria-hidden="true" />View</button></div>}
        </article>)}
      </div>
      {(loading || failed || !rows.length) && <div className="reports-record-empty" role={failed ? 'alert' : 'status'}>
        {loading ? <Loader2 size={24} className="cho-map-spin" aria-hidden="true" /> : <FileText size={24} aria-hidden="true" />}
        <p>{loading ? 'Loading report records…' : failed ? 'Report records are unavailable. Use Retry to reload the required data.' : filtered ? 'No records match your filters. Try another search or reset your filters.' : 'No recorded data is available for this report.'}</p>
      </div>}
    </div>
    {selected && <RecordDetails report={report} row={selected} onClose={() => setSelected(null)} />}
  </>
}
