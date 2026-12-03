import { useId, useRef, useState } from 'react'
import { Pencil, Plus, ShoppingCart, Trash2 } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { medicineFormulationLabel } from '../../../services/medicines'
import { createSubmissionId } from '../../../services/submissionIds'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'
import BHCFileAttachment from './BHCFileAttachment'
import BHCRequestDetailsDialog from './BHCRequestDetailsDialog'
import { PrescriptionFilePreview } from './BHCPrescriptionReview'
import './BHCReferralReviewDialog.css'

const blankMedicine = { name: '', type: '', dosage: '', quantity: 1 }
const makeDraft = (item = blankMedicine) => ({ ...item, draftId: createSubmissionId() })
const maxMedicines = 100

export default function BHCReferralReviewDialog({
  initialItems, initialMedicineName = '', prescriptionRequest, requestCode, patients = [], patientId, onClose, onSend,
}) {
  const formId = useId()
  const editor = useRef(null)
  const walkIn = !requestCode
  const hasPrescription = Boolean(prescriptionRequest?.prescriptionUrl)
  const [submissionId] = useState(createSubmissionId)
  const [items, setItems] = useState(() => initialItems.map(makeDraft))
  const [draft, setDraft] = useState(() => walkIn
    ? (initialItems.length < maxMedicines ? makeDraft({ ...blankMedicine, name: initialMedicineName }) : null)
    : items[0] || null)
  const [draftError, setDraftError] = useState('')
  const [saving, setSaving] = useState(false)
  const [prescription, setPrescription] = useState(null)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [error, setError] = useState('')
  const savedDraft = draft && items.find((item) => item.draftId === draft.draftId)
  const draftChanged = draft && Object.keys(blankMedicine).some((field) =>
    String(draft[field]) !== String((savedDraft || blankMedicine)[field]))
  const close = () => { if (!saving) onClose() }
  const resetDraft = (count = items.length) => {
    setDraft(walkIn && count < maxMedicines ? makeDraft() : null)
    setDraftError('')
  }
  const updateDraft = (field, value) => {
    setDraft((current) => ({ ...current, [field]: value }))
    setDraftError('')
  }
  const editItem = (item) => {
    if (draftChanged && item.draftId !== draft.draftId) {
      setDraftError('Save or cancel the medicine you’re editing first.')
    } else if (!draftChanged) {
      setDraft(item)
      setDraftError('')
    }
    requestAnimationFrame(() => editor.current?.scrollIntoView({ block: 'nearest' }))
  }
  const removeItem = (item) => {
    setItems((current) => current.filter((line) => line.draftId !== item.draftId))
    if (!draft || draft.draftId === item.draftId) resetDraft(items.length - 1)
  }
  const saveDraft = () => {
    const name = draft.name.trim()
    const quantity = Number(draft.quantity)
    if (!name || !Number.isInteger(quantity) || quantity < 1 || quantity > 1000) {
      setDraftError('Enter a medicine name and a quantity from 1 to 1,000.')
      return
    }
    const next = { ...draft, name, type: draft.type.trim(), dosage: draft.dosage.trim(), quantity }
    setItems((current) => savedDraft
      ? current.map((item) => item.draftId === draft.draftId ? next : item)
      : [...current, next])
    resetDraft(items.length + (savedDraft ? 0 : 1))
    setError('')
  }

  const submit = async (event) => {
    event.preventDefault()
    if (saving || cameraOpen) return
    if (walkIn && !prescription) {
      setError('Take a photo or upload the prescription before sending the referral.')
      return
    }
    if (draftChanged) {
      setDraftError('Save or cancel your changes before sending the referral.')
      editor.current?.scrollIntoView({ block: 'nearest' })
      return
    }
    if (!items.length) {
      setError('Add at least one medicine to the cart.')
      return
    }
    const form = new FormData(event.currentTarget)
    const reviewed = items.map((item) => ({
      ...(item.request_id && { request_id: item.request_id }),
      name: item.name.trim(), type: item.type.trim(), dosage: item.dosage.trim(), quantity: Number(item.quantity),
    }))
    if (reviewed.some((item) => !item.name)) {
      setError('Enter the medicine name on each line.')
      return
    }
    setSaving(true)
    setError('')
    try {
      await onSend({ items: reviewed, patientId: form.get('patient'), prescription, submissionId })
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, 'Unable to send the referral. Check the details and try again.'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <BHCRequestDetailsDialog title={walkIn ? 'Refer for Manual Review' : 'Review Medicines for CHO Referral'}
      context="Patient Medicine Distribution" requestCode={requestCode}
      className={`bhc-referral-review-dialog${walkIn ? ' is-walk-in' : hasPrescription ? ' has-prescription' : ''}`}
      scrollBody onClose={close} actions={
        <button className="mc-modal-button mc-modal-primary" type="submit" form={formId} disabled={saving || cameraOpen}>
          {saving ? 'Sending…' : 'Send to CHO Pharmacy'}
        </button>
      }>
      <div className="bhc-referral-review-layout">
        {hasPrescription && <PrescriptionFilePreview requestId={prescriptionRequest.backendId} hasPrescription />}
        <form id={formId} className="bhc-referral-review-form" onSubmit={submit}>
          <div className="bhc-referral-review-intro">
            <p>Enter the medicine details from the prescription. Items without a matching CHO Pharmacy inventory record go to <strong>Pending Review</strong>.</p>
            {error && <p className="patient-alert" role="alert">{error}</p>}
          </div>
          {walkIn && (
            <>
              <div className="bhc-dispense-patient bhc-referral-review-patient">
                <span aria-hidden="true">Patient</span>
                <SearchableReferralSelect name="patient" label="Patient" placeholder="Search patients…" defaultValue={patientId || ''}
                  items={patients.map((patient) => ({
                    value: patient.id, label: patient.name, description: [patient.accountCode, patient.barangay].filter(Boolean).join(' · '),
                  }))} required disabled={saving} />
              </div>
              <BHCFileAttachment file={prescription} onChange={(file) => { setPrescription(file); setError('') }}
                cameraOpen={cameraOpen} onCameraChange={setCameraOpen} disabled={saving} />
            </>
          )}
          <section className="bhc-referral-review-cart" aria-label="Medicine cart">
            <div className="bhc-referral-review-cart-heading">
              <h3><ShoppingCart size={17} aria-hidden="true" /> Medicine Cart</h3>
              <span role="status">{items.length} {items.length === 1 ? 'medicine' : 'medicines'}</span>
            </div>
            {draft && (
              <fieldset ref={editor} className="bhc-referral-review-item" disabled={saving} onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing && event.target.tagName === 'INPUT') {
                  event.preventDefault()
                  saveDraft()
                }
              }}>
                <legend>{savedDraft ? 'Edit medicine' : 'Add a medicine'}</legend>
                {draft.original && <p>Patient entered {medicineFormulationLabel(draft.original)} · Qty {draft.original.quantity}</p>}
                <div className="bhc-referral-review-fields">
                  <label className="bhc-referral-review-name">Medicine name
                    <input value={draft.name} maxLength={150} data-preserve-case
                      onChange={(event) => updateDraft('name', event.target.value)} />
                  </label>
                  <label>Type
                    <input value={draft.type} maxLength={100} placeholder="If specified" data-preserve-case
                      onChange={(event) => updateDraft('type', event.target.value)} />
                  </label>
                  <label>Dosage
                    <input value={draft.dosage} maxLength={100} placeholder="If specified" data-preserve-case
                      onChange={(event) => updateDraft('dosage', event.target.value)} />
                  </label>
                  <label>Quantity
                    <input type="number" value={draft.quantity} min="1" max="1000"
                      onChange={(event) => updateDraft('quantity', event.target.value)} />
                  </label>
                </div>
                {draftError && <p className="patient-alert" role="alert">{draftError}</p>}
                <div className="bhc-referral-review-editor-actions">
                  {(savedDraft || draftChanged) && (
                    <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => resetDraft()}>
                      {savedDraft ? 'Cancel Edit' : 'Clear'}
                    </button>
                  )}
                  <button className="mc-modal-button mc-modal-primary" type="button" onClick={saveDraft}>
                    {savedDraft ? 'Save Changes' : <><Plus size={15} aria-hidden="true" /> Add to Cart</>}
                  </button>
                </div>
              </fieldset>
            )}
            {items.length > 0 && (
              <ul className="bhc-referral-review-cart-list">
                {items.map((item) => (
                  <li key={item.draftId} data-editing={savedDraft?.draftId === item.draftId}>
                    <div className="bhc-referral-cart-medicine">
                      <strong data-preserve-case>{item.name}</strong>
                      <small data-preserve-case>{[item.type, item.dosage, `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</small>
                    </div>
                    <div className="bhc-referral-cart-actions">
                      <button className="mc-modal-button mc-modal-secondary bhc-referral-cart-edit" type="button" disabled={saving}
                        aria-label={`Edit ${item.name}`} onClick={() => editItem(item)}><Pencil size={15} aria-hidden="true" /><span>Edit</span></button>
                      <button className="mc-modal-button mc-modal-secondary mc-modal-icon-button" type="button" disabled={saving}
                        aria-label={`Remove ${item.name}`} onClick={() => removeItem(item)}><Trash2 size={16} aria-hidden="true" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </form>
      </div>
    </BHCRequestDetailsDialog>
  )
}
