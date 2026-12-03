import { useState } from 'react'
import { Download } from 'lucide-react'
import ReportExportDialog from './ReportExportDialog'

export default function ReportExportButton({ report, disabled = false, className = 'analytics-outline-action', label = 'Export CSV' }) {
  const [snapshot, setSnapshot] = useState(null)
  return <>
    <button className={className} type="button" disabled={disabled || !report.rows.length} onClick={() => setSnapshot(report)}><Download size={16} aria-hidden="true" />{label}</button>
    {snapshot && <ReportExportDialog report={snapshot} onClose={() => setSnapshot(null)} />}
  </>
}
