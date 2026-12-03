import { useEffect, useId, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { fetchMedicineLotChecks, medicineFormulationLabel, recordMedicineLotCheck } from '../../../services/medicines'
import { lotStockStatus } from '../../../services/medicineStockLots'
import { createSubmissionId } from '../../../services/submissionIds'
import StatusBadge from './StatusBadge'

const formatTime = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' })
const actions = [
  ['review', 'Mark as Reviewed'], ['adjust', 'Record Stock Adjustment'], ['remove', 'Remove from Usable Stock'],
]

export default function MedicineLotCheckDialog({ lot, onClose, onSaved }) {
  const dialog = useRef(null)
  const title = useId()
  const [mode, setMode] = useState('')
  const [quantity, setQuantity] = useState('')
  const [reason, setReason] = useState('')
  const [history, setHistory] = useState(null)
  const [historyError, setHistoryError] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const attempt = useRef(null)
  const status = lotStockStatus(lot)

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    const controller = new AbortController()
    fetchMedicineLotChecks(lot.backendId, controller.signal).then((records) => {
      if (!controller.signal.aborted) setHistory((current) => current ?? records)
    }).catch(() => {
      if (!controller.signal.aborted) setHistoryError('Unable to load recent lot checks.')
    })
    return () => { controller.abort(); element.close() }
  }, [lot.backendId])

  const selectMode = (action) => {
    setMode(action)
    setQuantity('')
    setReason('')
    setError('')
    attempt.current = null
  }

  const submit = async (event) => {
    event.preventDefault()
    if (!mode || saving) return
    const amount = Number(quantity)
    if (mode !== 'review' && (!quantity || !Number.isInteger(amount) || !reason.trim())) return
    const values = { action: mode, ...(mode !== 'review' && { quantity: amount, reason: reason.trim() }) }
    const fingerprint = JSON.stringify([lot.medicineId, lot.stocks, values])
    if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, id: createSubmissionId() }
    setSaving(true)
    setError('')
    try {
      const { inventory, check } = await recordMedicineLotCheck(lot, { ...values, submission_id: attempt.current.id })
      onSaved(inventory)
      setHistory((records) => [check, ...(records || []).filter((record) => record.id !== check.id)].slice(0, 20))
      selectMode('')
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Unable to save this lot check.'))
    } finally {
      setSaving(false)
    }
  }

  const close = () => { if (!saving) onClose() }

  return (
    <dialog ref={dialog} className="mc-modal mc-modal-workflow inventory-lot-check-dialog" aria-labelledby={title}
      onCancel={(event) => { event.preventDefault(); close() }}>
      <header className="mc-modal-header">
        <div><h2 id={title}>Review Stock Lot</h2><p>{lot.id} · {medicineFormulationLabel(lot)}</p></div>
        <button className="mc-modal-close" type="button" aria-label="Close lot review" onClick={close} disabled={saving}><X size={18} /></button>
      </header>
      <div className="mc-modal-scroll inventory-lot-check-body">
        <dl className="inventory-lot-check-summary">
          <div><dt>Batch / Lot</dt><dd>{lot.batch || lot.id}</dd></div>
          <div><dt>Expiry</dt><dd>{lot.expiry || 'Not recorded'}</dd></div>
          <div><dt>Recorded Quantity</dt><dd>{lot.stocks.toLocaleString('en-PH')} units</dd></div>
          <div><dt>Stock Status</dt><dd><StatusBadge status={status} /></dd></div>
        </dl>
        <div className="inventory-lot-check-actions" role="group" aria-label="Stock lot actions">
          {actions.map(([value, label]) => (
            <button key={value} type="button" className="mc-modal-choice" aria-pressed={mode === value}
              disabled={saving || (value === 'review' && (!lot.stocks || status === 'Expired')) || (value === 'remove' && !lot.stocks)}
              onClick={() => selectMode(value)}>{label}</button>
          ))}
        </div>
        {mode && <form id={`${title}-form`} className="inventory-lot-check-form" onSubmit={submit}>
          {mode === 'review' ? <p>Confirm you checked the expiry, count, and condition of this lot.</p> : <>
            <label>{mode === 'adjust' ? 'Actual Quantity' : 'Quantity to Remove'}
              <input type="number" required min={mode === 'remove' ? 1 : 0} max={mode === 'remove' ? lot.stocks : 2147483647}
                step="1" value={quantity} disabled={saving} onChange={(event) => setQuantity(event.target.value)} />
            </label>
            <label>Reason
              <textarea rows={2} required maxLength={500} value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} />
            </label>
          </>}
          {error && <p className="patient-alert" role="alert">{error}</p>}
        </form>}
        <section className="inventory-lot-check-history" aria-label="Recent lot checks">
          <h3>Recent Checks</h3>
          {historyError ? <p role="alert">{historyError}</p> : history?.length ? (
            <ul>{history.map((check) => <li key={check.id}>
              <strong>{check.label}</strong>
              <small>{check.staff} · {formatTime.format(new Date(check.recorded_at))}</small>
              {check.action !== 'review' && <span>{check.quantity_before} → {check.quantity_after} units · {check.reason}</span>}
            </li>)}</ul>
          ) : <p>{history ? 'No checks recorded.' : 'Loading checks…'}</p>}
        </section>
      </div>
      <footer className="mc-modal-actions">
        <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={close}>Close</button>
        {mode && <button className="mc-modal-button mc-modal-primary" type="submit" form={`${title}-form`} disabled={saving}>
          {saving ? 'Saving…' : mode === 'review' ? 'Save Review' : mode === 'adjust' ? 'Save Adjustment' : 'Confirm Removal'}
        </button>}
      </footer>
    </dialog>
  )
}
