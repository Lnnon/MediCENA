import { useSuccessToast } from './appToast'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { Download, Search, X } from 'lucide-react'
import { downloadReportCsv } from '../../../services/csvExport'
import { groupReportBarangays, selectReportBarangays } from '../../../services/reportLocations'
import './ReportExportDialog.css'

export default function ReportExportDialog({ report, onClose }) {
  const showSuccessToast = useSuccessToast()
  const dialog = useRef(null)
  const titleId = useId()
  const groups = useMemo(() => groupReportBarangays(report.rows), [report.rows])
  const [selected, setSelected] = useState(() => groups.map((group) => group.key))
  const [query, setQuery] = useState('')
  const [error, setError] = useState('')
  const hasBarangays = report.columns.some((column) => column.key === 'barangay') && groups.some((group) => group.key)
  const selectedRows = hasBarangays ? selectReportBarangays(report.rows, selected) : report.rows
  const visibleGroups = groups.filter((group) => group.name.toLowerCase().includes(query.trim().toLowerCase()))

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [])

  const download = () => {
    setError('')
    try {
      const filename = downloadReportCsv({ ...report, rows: selectedRows })
      showSuccessToast(`CSV prepared: ${filename} · ${selectedRows.length.toLocaleString()} rows.`)
      dialog.current.close()
    } catch {
      setError('The CSV could not be prepared. Please try again.')
    }
  }

  return <dialog ref={dialog} className="mc-modal report-export-dialog" aria-labelledby={titleId} onClose={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) dialog.current.close() }}>
    <header className="mc-modal-header report-export-heading"><div><span>{report.category}</span><h2 id={titleId}>Export {report.title}</h2></div>
        <button className="mc-modal-close report-export-close" type="button" aria-label="Close CSV export" onClick={() => dialog.current.close()}><X size={21} aria-hidden="true" /></button>
    </header>
    <div className="report-export-content">
      <p>CSV includes a report category, report name, and labeled column headers. Rows are grouped by barangay where available.</p>
      {hasBarangays ? <>
        <label className="report-export-search"><Search size={17} aria-hidden="true" /><input type="search" aria-label="Search barangays" placeholder="Search barangays…" value={query} onChange={(event) => setQuery(event.target.value)} /></label>
        <div className="report-export-selection"><span>{selected.length} of {groups.length} groups selected</span>
          <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setSelected(groups.map((group) => group.key))}>Select all</button>
          <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setSelected([])}>Clear</button>
        </div>
        <fieldset className="report-export-checklist"><legend>Barangays to include</legend>
          {visibleGroups.map((group) => <label key={group.key || 'unassigned'}><input type="checkbox" checked={selected.includes(group.key)} onChange={(event) => {
            const checked = event.target.checked
            setSelected((current) => checked ? [...new Set([...current, group.key])] : current.filter((key) => key !== group.key))
          }} /><span>{group.name}</span><small>{group.count} {group.count === 1 ? 'row' : 'rows'}</small></label>)}
          {!visibleGroups.length && <p>No barangays match your search.</p>}
        </fieldset>
      </> : <p className="report-export-scope">{report.columns.some((column) => column.key === 'barangay') ? 'These records have no recorded barangay. All available rows are included.' : 'All available report rows are included.'}</p>}
      <p className="report-export-count" role="status">{selectedRows.length} of {report.rows.length} rows will be exported.</p>
      {error && <p className="report-export-error" role="alert">{error}</p>}
    </div>
    <footer className="mc-modal-actions report-export-actions"><button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => dialog.current.close()}>Cancel</button>
        <button className="mc-modal-button mc-modal-primary report-export-download" type="button" disabled={!selectedRows.length} onClick={download}><Download size={17} aria-hidden="true" />Download CSV ({selectedRows.length})</button>
    </footer>
  </dialog>
}
