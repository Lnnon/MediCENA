import { useId, useState } from 'react'
import { AlertTriangle, PackageCheck } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { medicineFormulationLabel, recordMedicineSupplyReceipt } from '../../../services/medicines'
import SupplyReceiptHistory from '../shared/SupplyReceiptHistory'
import BHCFileAttachment from './BHCFileAttachment'
import BHCRequestDetailsDialog from './BHCRequestDetailsDialog'
import { DocumentFilePreview } from './BHCPrescriptionReview'

export default function BHCMedicineReceiptDialog({ request, onSaved, onClose }) {
  const formId = useId()
  const [quantity, setQuantity] = useState('')
  const [proof, setProof] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [isReport, setIsReport] = useState(false)
  const [reason, setReason] = useState('')
  const [notes, setNotes] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const actual = Number(quantity)
  const validCount = quantity !== '' && Number.isInteger(actual) && actual >= 0 && actual <= 2147483647
  const wrongCount = validCount && actual !== request.quantity
  const canSubmit = request.rawStatus === 'dispatched' && validCount && !cameraOpen && !request.openDiscrepancy
    && (isReport ? reason && notes.trim() : !wrongCount && proof)
  const lot = request.dispatchedMedicine

  const changeMode = () => {
    setIsReport(!isReport)
    setError('')
  }

  const submit = async (event) => {
    event.preventDefault()
    if (!canSubmit || saving) return
    setSaving(true)
    setError('')
    try {
      const updated = await recordMedicineSupplyReceipt(request.backendId, {
        quantity: actual, proof, reason: isReport ? reason : '', notes: notes.trim(),
      })
      onSaved(updated, isReport)
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, 'Unable to save the delivery record.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <BHCRequestDetailsDialog title={isReport ? 'Report Delivery Discrepancy' : 'Confirm Supply Receipt'} context="Medicine Supply"
      requestCode={request.id} label="Confirm supply receipt" className="bhc-supply-receipt-dialog" scrollBody
      onClose={() => { if (!saving) onClose() }} actions={<>
        <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={changeMode}>
          {!isReport && <AlertTriangle size={15} aria-hidden="true" />}{isReport ? 'Back to Receipt' : 'Report Discrepancy'}
        </button>
        <button className="mc-modal-button mc-modal-primary" type="submit" form={formId} disabled={!canSubmit || saving}>
          <PackageCheck size={15} aria-hidden="true" />{saving ? 'Saving…' : isReport ? 'Send to Pharmacy' : 'Confirm Receipt'}
        </button>
      </>}>
      <div className="bhc-receipt-layout">
        <BHCFileAttachment file={proof} onChange={setProof} cameraOpen={cameraOpen} onCameraChange={setCameraOpen}
          disabled={saving} documentName="delivery-receipt" label={isReport ? 'Supporting photo or PDF (optional)' : 'Signed Delivery Receipt (required)'}
          renderPreview={(file) => <DocumentFilePreview key={file ? `${file.name}:${file.lastModified}` : 'empty'} localFile={file}
            documentName="delivery receipt" emptyMessage="Take a photo or upload a file to preview it here." showOpenInNewTab />} />
        <div className="bhc-receipt-details">
          <section>
            <h3>Delivery Details</h3>
            <dl>
              <div><dt>Medicine</dt><dd>{lot ? medicineFormulationLabel(lot) : request.medicineName}</dd></div>
              <div><dt>Dispatched Quantity</dt><dd>{request.quantity.toLocaleString('en-PH')} unit(s)</dd></div>
              <div><dt>Batch</dt><dd>{lot?.batch || 'Not recorded'}</dd></div>
              <div><dt>Expiry</dt><dd>{lot?.expiry || 'Not recorded'}</dd></div>
            </dl>
          </section>
          <form id={formId} className="bhc-supply-receipt-form" onSubmit={submit}>
            <label>Actual Quantity Received
              <input type="number" min="0" max="2147483647" step="1" required value={quantity} disabled={saving} onChange={(event) => setQuantity(event.target.value)} />
            </label>
            {!isReport && wrongCount && <p className="patient-alert" role="status">The actual count differs from the dispatched quantity. Report a discrepancy.</p>}
            {isReport && <>
              <label>Discrepancy
                <select required value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)}>
                  <option value="">Select a reason</option>
                  <option value="quantity">Quantity mismatch</option>
                  <option value="damage">Damaged stock</option>
                  <option value="batch">Wrong batch or medicine</option>
                </select>
              </label>
              <label>Describe the discrepancy
                <textarea required rows={3} maxLength={1000} value={notes} disabled={saving} onChange={(event) => setNotes(event.target.value)} />
              </label>
            </>}
            {error && <p className="patient-alert" role="alert">{error}</p>}
          </form>
          {request.receipts?.length > 0 && (
            <details className="bhc-receipt-previous-records">
              <summary>Previous receipt records ({request.receipts.length})</summary>
              <SupplyReceiptHistory requestId={request.backendId} records={request.receipts} showHeading={false} />
            </details>
          )}
        </div>
      </div>
    </BHCRequestDetailsDialog>
  )
}
