import StatusBadge from './StatusBadge'
import { useState } from 'react'
import { FileDown } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { downloadMedicineSupplyProof } from '../../../services/medicines'
import './SupplyReceiptHistory.css'

const dateTime = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })

export default function SupplyReceiptHistory({ requestId, records = [], showHeading = true }) {
  const [downloadingId, setDownloadingId] = useState(null)
  const [error, setError] = useState('')

  const download = async (record) => {
    if (downloadingId) return
    setDownloadingId(record.id)
    setError('')
    try {
      await downloadMedicineSupplyProof(requestId, record.id)
    } catch (downloadError) {
      setError(getApiErrorMessage(downloadError, 'Unable to download the receipt attachment.'))
    } finally {
      setDownloadingId(null)
    }
  }

  if (!records.length) return null

  return (
    <section className="supply-receipt-history">
      {showHeading && <h3>Receipt Records</h3>}
      {records.map((record) => (
        <div className="supply-receipt-record" key={record.id}>
          <dl>
            <div><dt>{record.reason ? 'Discrepancy' : 'Outcome'}</dt><dd><StatusBadge status={record.reason ? 'Needs Review' : 'Received'}>{record.reason || 'Receipt confirmed'}</StatusBadge></dd></div>
            <div><dt>Actual Quantity</dt><dd>{record.quantity.toLocaleString('en-PH')} unit(s)</dd></div>
            <div><dt>{record.reason ? 'Reported By' : 'Received By'}</dt><dd>{record.submittedBy}</dd></div>
            <div><dt>{record.reason ? 'Reported On' : 'Received On'}</dt><dd>{dateTime.format(new Date(record.submittedAt))}</dd></div>
            {record.notes && <div className="supply-receipt-note"><dt>Notes</dt><dd>{record.notes}</dd></div>}
            {record.reviewedAt && <div className="supply-receipt-note"><dt>Pharmacy Resolution</dt>
              <dd>{record.reviewNotes}<small>{record.reviewedBy} · {dateTime.format(new Date(record.reviewedAt))}</small></dd></div>}
          </dl>
          {record.hasProof && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={downloadingId !== null} onClick={() => download(record)}>
            <FileDown size={15} aria-hidden="true" />{downloadingId === record.id ? 'Downloading…' : 'Download Proof'}
          </button>}
        </div>
      ))}
      {error && <p className="patient-alert" role="alert">{error}</p>}
    </section>
  )
}
