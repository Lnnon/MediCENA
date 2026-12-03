import { useMemo, useRef, useState } from 'react'
import { FileText, Search, X } from 'lucide-react'
import './BHCDistributionRecordsDialog.css'

const dateFormat = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'UTC' })
const quantityFormat = new Intl.NumberFormat('en-PH')

function formatReleasedDate(date) {
  if (!date) return '—'
  const day = new Date(date)
  return Number.isNaN(day.getTime()) ? date : dateFormat.format(day)
}

export default function BHCDistributionRecordsDialog({ dialogRef, distributions }) {
  const [search, setSearch] = useState('')
  const searchInput = useRef(null)
  const body = useRef(null)
  const records = useMemo(() => {
    const query = search.trim().toLowerCase()
    return distributions.map((item) => ({
      ...item,
      releasedDate: formatReleasedDate(item.distributedAt),
    })).filter((item) => [
      item.patientName, [item.medicineName, item.dosage].filter(Boolean).join(' '),
      item.instructions, item.distributedAt, item.releasedDate,
    ].some((value) => String(value || '').toLowerCase().includes(query)))
  }, [distributions, search])

  const updateSearch = (value) => {
    setSearch(value)
    body.current.scrollTop = 0
  }
  const close = () => dialogRef.current.close()

  return (
    <dialog ref={dialogRef} className="mc-modal mc-modal-workflow bhc-distribution-records-dialog" aria-labelledby="bhc-distribution-records-title">
      <header className="mc-modal-header">
        <h2 id="bhc-distribution-records-title">Patient Distribution Records</h2>
        <button className="mc-modal-close" type="button" aria-label="Close distribution records" onClick={close}><X size={18} aria-hidden="true" /></button>
      </header>
      <div className="bhc-records-toolbar">
        <div className="bhc-records-search">
          <Search size={17} aria-hidden="true" />
          <input ref={searchInput} type="search" aria-label="Search distribution records" placeholder="Patient, medicine, or date"
            value={search} onChange={(event) => updateSearch(event.target.value)} />
          {search && (
            <button type="button" className="bhc-records-clear" aria-label="Clear search" onClick={() => {
              updateSearch('')
              searchInput.current.focus()
            }}><X size={16} aria-hidden="true" /></button>
          )}
        </div>
      </div>
      <div ref={body} className="mc-modal-scroll bhc-records-body" role="region" aria-label="Distribution records results" tabIndex={records.length ? 0 : undefined}>
        {records.length ? (
          <table className="bhc-records-table" role="table" aria-label="Patient medicine releases">
            <thead role="rowgroup">
              <tr role="row">
                <th scope="col" role="columnheader" className="bhc-records-patient">Patient</th>
                <th scope="col" role="columnheader" className="bhc-records-medicine">Medicine</th>
                <th scope="col" role="columnheader" className="bhc-records-quantity">Quantity</th>
                <th scope="col" role="columnheader" className="bhc-records-date">Released</th>
                <th scope="col" role="columnheader" className="bhc-records-instructions">Instructions</th>
              </tr>
            </thead>
            <tbody role="rowgroup">
              {records.map((record) => (
                <tr key={record.backendId} role="row">
                  <th scope="row" role="rowheader" className="bhc-records-patient">{record.patientName}</th>
                  <td role="cell" className="bhc-records-medicine">
                    <strong>{record.medicineName}</strong>
                    {record.dosage && <small>{record.dosage}</small>}
                  </td>
                  <td role="cell" className="bhc-records-quantity">
                    <span className="bhc-records-mobile-label" aria-hidden="true">Quantity</span>
                    {quantityFormat.format(record.quantity)}
                  </td>
                  <td role="cell" className="bhc-records-date">
                    <span className="bhc-records-mobile-label" aria-hidden="true">Released</span>
                    {record.distributedAt ? <time dateTime={record.distributedAt}>{record.releasedDate}</time> : '—'}
                  </td>
                  <td role="cell" className="bhc-records-instructions">
                    <span className="bhc-records-mobile-label" aria-hidden="true">Instructions</span>
                    <span data-preserve-case>{record.instructions || '—'}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="bhc-records-empty" role="status"><FileText size={20} aria-hidden="true" />
            {distributions.length ? 'No distribution records match your search.' : 'No patient distributions recorded yet.'}
          </p>
        )}
      </div>
      <footer className="mc-modal-actions">
        <button className="mc-modal-button mc-modal-secondary" type="button" onClick={close}>Close</button>
      </footer>
    </dialog>
  )
}
