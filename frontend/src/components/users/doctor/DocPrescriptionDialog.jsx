import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, Plus, Trash2, X } from 'lucide-react'
import MedicineCombobox from '../shared/MedicineCombobox'
import DosageCombobox from '../shared/DosageCombobox'
import { CONSULTATION_DRAFT_STORAGE_PREFIX, getStoredUser } from '../../../services/authUser'
import medicines from '../../../../../backend/core/data/medicine_catalog.json'
import './DocPrescriptionDialog.css'

const prescriptionTypes = ['tablet', 'capsule', 'syrup']
const dosageKey = (value) => value.replace(/\s+/g, '').toLowerCase()
const dosageOptions = Object.fromEntries(prescriptionTypes.map((type) => [type,
  [...new Map(medicines.flatMap((item) => item.reference_presentations || [])
    .filter((item) => item.form.toLowerCase() === type && item.strength && !/^to be verified$/i.test(item.strength))
    .map((item) => [dosageKey(item.strength), item.strength])).values()]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true })),
]))
const frequencyOptions = ['Once daily', 'Twice daily', 'Three times daily', 'Four times daily', 'Every 4 hours', 'Every 6 hours', 'Every 8 hours', 'Every 12 hours', 'Every 24 hours', 'At bedtime', 'As needed', 'As directed', 'Single dose']
const durationOptions = ['1 day', '2 days', '3 days', '5 days', '7 days', '10 days', '14 days', '21 days', '28 days', '30 days', 'Until follow-up', 'As directed']
const newMedicine = () => ({ medicine_name: '', dosage: '', dose: '', frequency: '', duration: '', quantity: 1 })
const prescriptionValues = (items) => items.map(({ medicine_name, dosage, dose, frequency, duration, quantity }) => ({ medicine_name, dosage, dose, frequency, duration, quantity }))

function draftKey(referral) {
  const user = getStoredUser()
  return user && referral.consultationRecord?.id
    ? `${CONSULTATION_DRAFT_STORAGE_PREFIX}${user.id ?? user.username}:prescription:${referral.consultationRecord.id}` : null
}

function initialItems(referral) {
  const saved = referral.consultationRecord.prescriptions || []
  if (!saved.some((item) => item.dispensed_at)) {
    try {
      const draft = JSON.parse(sessionStorage.getItem(draftKey(referral)) || 'null')
      if (Array.isArray(draft?.items) && draft.baseline === JSON.stringify(prescriptionValues(saved))) return draft.items
    } catch { /* A saved prescription remains available when browser storage is unavailable. */ }
  }
  return saved.length ? prescriptionValues(saved) : [newMedicine()]
}

export default function DocPrescriptionDialog({ referral, onNext, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  const [items, setItems] = useState(() => initialItems(referral))
  const [error, setError] = useState('')
  const [draftFailed, setDraftFailed] = useState(false)
  const savedItems = referral.consultationRecord.prescriptions || []
  const locked = savedItems.some((item) => item.dispensed_at)

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => { element.close(); previousFocus?.focus() }
  }, [])

  const updateItems = (next) => {
    setItems(next)
    setError('')
    try {
      const key = draftKey(referral)
      if (!key) throw new Error('No draft key')
      sessionStorage.setItem(key, JSON.stringify({ items: next, baseline: JSON.stringify(prescriptionValues(savedItems)) }))
      setDraftFailed(false)
    } catch { setDraftFailed(true) }
  }
  const updateMedicine = (index, field, value) => updateItems(items.map((item, itemIndex) => {
    if (itemIndex !== index) return item
    if (field === 'medicine_name' && value !== item.medicine_name) return { ...item, medicine_name: value, dosage: '', dose: '' }
    if (field === 'dosage') return { ...item, dosage: value, dose: '' }
    return { ...item, [field]: value }
  }))

  const next = (event) => {
    event.preventDefault()
    if (locked) { onNext(referral); return }
    if (!items.length) { setError('Add at least one medicine, or finish without a prescription.'); return }
    const invalid = items.findIndex((item) => ['medicine_name', 'dose', 'dosage', 'frequency', 'duration'].some((field) => !String(item[field] || '').trim())
      || !prescriptionTypes.includes(String(item.dosage).toLowerCase())
      || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 1 || Number(item.quantity) > 1000)
    if (invalid !== -1) { setError(`Complete the medicine details and enter a quantity from 1 to 1000 for medicine ${invalid + 1}.`); return }
    setError('')
    onNext(referral, prescriptionValues(items).map((item) => ({
      ...item, medicine_name: item.medicine_name.trim(), dosage: item.dosage.toLowerCase(), quantity: Number(item.quantity),
    })), () => {
      try { sessionStorage.removeItem(draftKey(referral)) } catch { /* The prescription is already saved. */ }
    })
  }

  return <dialog ref={dialog} className="mc-modal mc-modal-workflow doc-prescription-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="mc-modal-header"><div><span>Consultation completed</span><h2 id={titleId}>Prescription</h2><p>{referral.patient} · {referral.code}</p></div>
      <button className="mc-modal-close" type="button" aria-label="Close prescription form" onClick={onClose}><X size={18} /></button></header>
    <form id={titleId + '-form'} className="doc-prescription-body" onSubmit={next}>
      {!locked && <p className="doc-prescription-step">Add the prescribed medicines, then select Next to open the prescription.</p>}
      {locked && <p className="doc-prescription-notice" role="status">This prescription has dispensed medicines and is available for viewing and printing. Start a new consultation for new medication.</p>}
      <fieldset disabled={locked}>
        <legend className="doc-prescription-legend">Prescribed medicines <span>{items.length} / 30</span></legend>
        <div className="doc-prescription-items">
          {items.map((item, index) => <section className="doc-prescription-medicine-card" key={index} aria-label={'Medicine ' + (index + 1)}>
            <header><h3>Medicine {index + 1}</h3><button type="button" className="doc-prescription-remove" aria-label={'Remove medicine ' + (index + 1)} onClick={() => updateItems(items.filter((_, itemIndex) => itemIndex !== index))}><Trash2 size={15} aria-hidden="true" />Remove</button></header>
            <div className="doc-prescription-inputs">
              <div className="doc-prescription-medicine-name"><span>Medicine *</span><MedicineCombobox value={item.medicine_name} disabled={locked}
                onChange={(value) => updateMedicine(index, 'medicine_name', value)} /></div>
              <label>Type *{locked && !prescriptionTypes.includes(String(item.dosage).toLowerCase())
                ? <input aria-label="Type" readOnly value={item.dosage} />
                : <select aria-label="Type" required value={prescriptionTypes.includes(String(item.dosage).toLowerCase()) ? item.dosage.toLowerCase() : ''} onChange={(event) => updateMedicine(index, 'dosage', event.target.value)}>
                  <option value="">Select type</option>{prescriptionTypes.map((value) => <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>)}
                </select>}</label>
              <label>Dosage *<DosageCombobox value={item.dose} name="dose" label="Dosage" maxLength={100}
                options={dosageOptions[String(item.dosage).toLowerCase()] || []} disabled={locked || !prescriptionTypes.includes(String(item.dosage).toLowerCase())}
                onChange={(value) => updateMedicine(index, 'dose', value)} /></label>
              <label>Frequency *<DosageCombobox value={item.frequency} name="frequency" label="Frequency" maxLength={120}
                options={frequencyOptions} disabled={locked} disabledPlaceholder="Select or type frequency" onChange={(value) => updateMedicine(index, 'frequency', value)} /></label>
              <label>Duration *<DosageCombobox value={item.duration} name="duration" label="Duration" maxLength={100}
                options={durationOptions} disabled={locked} disabledPlaceholder="Select or type duration" onChange={(value) => updateMedicine(index, 'duration', value)} /></label>
              <label>Quantity *<input required type="number" min={1} max={1000} step={1} value={item.quantity} onChange={(event) => updateMedicine(index, 'quantity', event.target.value)} /></label>
            </div>
          </section>)}
        </div>
        {!locked && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={items.length >= 30} onClick={() => updateItems([...items, newMedicine()])}><Plus size={16} aria-hidden="true" />Add medicine</button>}
      </fieldset>
      {draftFailed && <p className="doc-prescription-draft" role="status">Keep this form open until you finish to retain your changes.</p>}
      {error && <p className="patient-alert" role="alert">{error}</p>}
    </form>
    <footer className="mc-modal-actions"><button className="mc-modal-button mc-modal-secondary" type="button" onClick={onClose}>{savedItems.length ? 'Close' : 'Finish Without Prescription'}</button>
      <button className="mc-modal-button mc-modal-primary" type="submit" form={titleId + '-form'}>Next<ArrowRight size={16} aria-hidden="true" /></button></footer>
  </dialog>
}
