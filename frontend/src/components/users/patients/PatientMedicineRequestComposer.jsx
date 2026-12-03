import { FileText, Loader2, Plus, Send, ShoppingCart, Trash2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import BHCFileAttachment from '../bhc/BHCFileAttachment'
import { DocumentFilePreview } from '../bhc/BHCPrescriptionReview'
import MedicineCombobox from '../shared/MedicineCombobox'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { createPatientMedicineRequestCart, patientMedicineTypes } from '../../../services/medicines'
import './PatientMedicineCart.css'

const emptyMedicine = { medicineName: '', type: '', dosage: '', quantity: 1 }
const validQuantity = (quantity) => Number.isInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= 1000
const selectionKey = (item) => [item.medicineName.toLowerCase(), item.type, item.dosage.toLowerCase().replace(/\s+/g, '')].join('|')

export function PatientMedicineDialog({ title, subtitle, children, actions, onClose, busy = false, className = '' }) {
  const dialog = useRef(null)
  const titleId = useId()
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  return <dialog ref={dialog} className={'mc-modal mc-modal-workflow patient-medicine-dialog ' + className} aria-labelledby={titleId}
    aria-busy={busy || undefined} onCancel={(event) => { event.preventDefault(); if (!busy) onClose() }}>
    <header className="mc-modal-header">
      <div><span>Medicine</span><h2 id={titleId}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div>
      <button className="mc-modal-close" type="button" aria-label={'Close ' + title} disabled={busy} onClick={onClose}>
        <X size={18} aria-hidden="true" />
      </button>
    </header>
    <div className="mc-modal-scroll">{children}</div>
    <footer className="mc-modal-actions">
      {actions || <button className="mc-modal-secondary" type="button" onClick={onClose}>Close</button>}
    </footer>
  </dialog>
}

function MedicineTypeSelect({ value, onChange, disabled }) {
  return <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
    <option value="">Select type</option>
    {patientMedicineTypes.map((type) => <option key={type}>{type}</option>)}
  </select>
}

export default function PatientMedicineRequestComposer({ onClose, onSubmitted, subtitle }) {
  const formId = useId()
  const [prescription, setPrescription] = useState(null)
  const [notes, setNotes] = useState('')
  const [draft, setDraft] = useState(emptyMedicine)
  const [items, setItems] = useState([])
  const [cameraOpen, setCameraOpen] = useState(false)
  const [cartError, setCartError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const nextItemId = useRef(1)
  const submitting = useRef(false)
  const cartAlert = useRef(null)

  useEffect(() => {
    if (cartError) cartAlert.current?.focus()
  }, [cartError])

  const addMedicine = () => {
    if (!draft.medicineName || !draft.type || !draft.dosage.trim()) {
      setCartError('Select a medicine and type, then enter the dosage from your prescription.')
      return
    }
    if (!validQuantity(draft.quantity)) { setCartError('Enter a whole-number quantity from 1 to 1000.'); return }
    if (items.length >= 100) { setCartError('You can add up to 100 medicines in one request.'); return }
    if (items.some((item) => selectionKey(item) === selectionKey(draft))) {
      setCartError('This medicine, type, and dosage are already in the cart. Update its quantity below.')
      return
    }
    const item = { ...draft, dosage: draft.dosage.trim(), key: nextItemId.current++ }
    setItems((current) => [...current, item])
    setDraft(emptyMedicine)
    setCartError('')
  }

  const updateItem = (key, changes) => {
    setItems((current) => current.map((item) => item.key === key ? { ...item, ...changes } : item))
    setCartError('')
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (submitting.current || cameraOpen) return
    setSubmitError('')
    if (!items.length) { setCartError('Add at least one medicine to the cart.'); return }
    if (draft.medicineName || draft.type || draft.dosage.trim() || Number(draft.quantity) !== 1) {
      setCartError('Add your selected medicine to the cart before sending the request.')
      return
    }
    if (items.some((item) => !item.type || !item.dosage.trim() || !validQuantity(item.quantity))) {
      setCartError('Select a type and enter a dosage and whole-number quantity from 1 to 1000 for every medicine.')
      return
    }
    if (new Set(items.map(selectionKey)).size !== items.length) {
      setCartError('Each medicine, type, and dosage should appear only once. Combine its quantity in one cart item.')
      return
    }
    if (!prescription) { setSubmitError('Attach your doctor’s prescription before sending the request.'); return }

    setCartError('')
    submitting.current = true
    setIsSubmitting(true)
    try {
      const requests = await createPatientMedicineRequestCart({ prescription, notes, items })
      onSubmitted(requests)
    } catch (error) {
      setSubmitError(getApiErrorMessage(error, 'Unable to submit medicine request.'))
    } finally {
      submitting.current = false
      setIsSubmitting(false)
    }
  }

  return <PatientMedicineDialog title="New Medicine Request" subtitle={subtitle} className="patient-medicine-compose" busy={isSubmitting} onClose={onClose}
    actions={<>
      {submitError && <p role="alert">{submitError}</p>}
      <button className="mc-modal-secondary" type="button" disabled={isSubmitting} onClick={onClose}>Cancel</button>
      <button className="mc-modal-primary" type="submit" form={formId} disabled={isSubmitting || cameraOpen}>
        {isSubmitting ? <Loader2 className="cho-map-spin" size={16} aria-hidden="true" /> : <Send size={16} aria-hidden="true" />}
        {isSubmitting ? 'Sending…' : 'Send Request'}
      </button>
    </>}>
    <form id={formId} className="patient-medicine-compose-grid" onSubmit={handleSubmit} noValidate>
      <section className="patient-medicine-panel" aria-label="Prescription">
        <header><h3><FileText size={16} aria-hidden="true" />Prescription</h3><span>Required</span></header>
        <BHCFileAttachment label="Doctor’s prescription" file={prescription} cameraOpen={cameraOpen} onCameraChange={setCameraOpen}
          onChange={(file) => { setPrescription(file); setSubmitError('') }} disabled={isSubmitting}
          renderPreview={(file) => file
            ? <DocumentFilePreview key={file.name + ':' + file.lastModified} localFile={file} documentName="prescription" />
            : <div className="patient-prescription-placeholder"><FileText size={28} aria-hidden="true" />
              <strong>No prescription attached</strong><span>Take a photo or upload a PDF, JPG, PNG, or WebP (up to 10 MB).</span>
            </div>} />
      </section>
      <section className="patient-medicine-panel" aria-label="Medicine cart">
        <header><h3><ShoppingCart size={16} aria-hidden="true" />Medicine Cart</h3><span aria-live="polite">{items.length} selected</span></header>
        <div className="patient-medicine-panel-body">
          <div className="patient-cart-add-fields">
            <label className="patient-cart-full"><span>Medicine *</span>
              <MedicineCombobox value={draft.medicineName} required={false} disabled={isSubmitting}
                onChange={(medicineName) => setDraft((current) => ({ ...current, medicineName, type: '' }))} />
            </label>
            <label><span>Type *</span><MedicineTypeSelect value={draft.type} disabled={isSubmitting}
              onChange={(type) => setDraft((current) => ({ ...current, type }))} /></label>
            <label><span>Dosage *</span><input type="text" maxLength={100} value={draft.dosage} disabled={isSubmitting}
              onChange={(event) => setDraft((current) => ({ ...current, dosage: event.target.value }))} placeholder="As prescribed" /></label>
            <label><span>Quantity *</span><input type="number" min="1" max="1000" step="1" value={draft.quantity} disabled={isSubmitting}
              onChange={(event) => setDraft((current) => ({ ...current, quantity: event.target.value }))} /></label>
          </div>
          <div className="patient-cart-add-row">
            <p>Copy the dosage from your prescription.</p>
            <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isSubmitting || items.length >= 100} onClick={addMedicine}>
              <Plus size={16} aria-hidden="true" />Add to Cart
            </button>
          </div>
          <div ref={cartAlert} tabIndex={-1} className="patient-cart-feedback">{cartError && <p role="alert">{cartError}</p>}</div>
          {items.length > 0 ? <div className="patient-cart-scroll" role="region" aria-label="Selected medicines" tabIndex={0}>
            <table className="patient-cart-table" aria-label="Medicines in this request">
              <thead><tr><th scope="col">Medicine</th><th scope="col">Qty</th><th scope="col"><span className="patient-medicine-visually-hidden">Actions</span></th></tr></thead>
              <tbody>{items.map((item) => <tr key={item.key}>
                <td><strong>{item.medicineName}</strong><small>{item.type} · {item.dosage}</small>
                  <details className="patient-cart-edit">
                    <summary>Edit type / dosage</summary>
                    <label><span>Type</span><MedicineTypeSelect value={item.type} disabled={isSubmitting} onChange={(type) => updateItem(item.key, { type })} /></label>
                    <label><span>Dosage</span><input type="text" maxLength={100} value={item.dosage} disabled={isSubmitting}
                      onChange={(event) => updateItem(item.key, { dosage: event.target.value })} /></label>
                  </details>
                </td>
                <td><input aria-label={'Quantity for ' + item.medicineName + ' ' + item.dosage} type="number" min="1" max="1000" step="1"
                  value={item.quantity} disabled={isSubmitting} onChange={(event) => updateItem(item.key, { quantity: event.target.value })} /></td>
                <td><button className="mc-modal-button mc-modal-secondary mc-modal-icon-button" type="button" disabled={isSubmitting}
                  aria-label={'Remove ' + item.medicineName + ' ' + item.dosage} onClick={() => { setItems((current) => current.filter((line) => line.key !== item.key)); setCartError('') }}>
                  <Trash2 size={16} aria-hidden="true" />
                </button></td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="patient-cart-empty">Add the medicines listed on your prescription.</p>}
          <label className="patient-cart-notes"><span>Notes <small>(optional)</small></span>
            <textarea rows="2" value={notes} disabled={isSubmitting} onChange={(event) => setNotes(event.target.value)} placeholder="Remarks for BHC staff" />
          </label>
        </div>
      </section>
    </form>
  </PatientMedicineDialog>
}
