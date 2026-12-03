import { useEffect, useRef, useState } from 'react'
import { FileText, Pill, Trash2, X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import {
  fetchPharmacyCatalog, hasNamedPatientMedicine, hasUsableMedicineStock, isMedicineLotExpired, medicineFormulationLabel,
  medicineLotLabel, needsBhcStockReview, normalizeMedicineName,
} from '../../../services/medicines'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'
import { PrescriptionFilePreview } from './BHCPrescriptionReview'
import BHCDispenseMedicinePicker from './BHCDispenseMedicinePicker'
import BHCReferralReviewDialog from './BHCReferralReviewDialog'
import BHCRequestDetailsDialog from './BHCRequestDetailsDialog'

const normalize = normalizeMedicineName
const normalizeDosage = (value) => normalize(value).replace(/\s+/g, '')
const maxItems = 100
const referralQuantityLimit = 1000
const matchesRequest = (item, name, type, dosage) => normalize(item.name) === name &&
  (!type || normalize(item.type) === normalize(type)) && (!dosage || normalizeDosage(item.dosage) === normalizeDosage(dosage))

function uniqueFormulations(items) {
  const seen = new Set()
  return items.filter((item) => {
    const fields = [normalize(item.name), normalize(item.type), normalizeDosage(item.dosage)]
    if (!fields.every(Boolean)) return true
    const key = JSON.stringify(fields)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function BHCMedicineReleaseDialog({ request, patients, inventory, initiallyReferring, onClose, onAccept, onRelease, onRefer, onReferForReview }) {
  const dialog = useRef(null)
  const form = useRef(null)
  const prescriptionButton = useRef(null)
  const requestName = normalize(request.medicineName)
  const receivedReferral = request.pharmacyRequest?.rawStatus === 'released' && !request.pharmacyRequest.dispensedMedicine ? request.pharmacyRequest : null
  const requiresReview = needsBhcStockReview(request)
  const [changingStock, setChangingStock] = useState(false)
  const [confirmedStock, setConfirmedStock] = useState(false)
  const [showPrescription, setShowPrescription] = useState(false)
  const [referring, setReferring] = useState(initiallyReferring)
  const [manualReview, setManualReview] = useState(null)
  const [selectedReferralName, setSelectedReferralName] = useState('')
  const [formulations, setFormulations] = useState(null)
  const [catalogAttempt, setCatalogAttempt] = useState(0)
  const [catalogError, setCatalogError] = useState('')
  const [releaseCart, setReleaseCart] = useState(() => {
    if (receivedReferral) {
      return [{ medicineId: receivedReferral.medicineId, quantity: receivedReferral.quantity }]
    }
    if (request.acceptedBhcMedicine) {
      return [{ medicineId: request.acceptedBhcMedicine.medicineId, quantity: request.acceptedBhcQuantity }]
    }
    return []
  })
  const [referralCart, setReferralCart] = useState([])
  const [instructions, setInstructions] = useState('')
  const [notes, setNotes] = useState(request.id || '')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const stockByMedicine = new Map(inventory.map((item) => [item.medicineId, item]))
  const acceptedMedicine = request.acceptedBhcMedicine
  const acceptedLot = stockByMedicine.get(acceptedMedicine?.medicineId) || acceptedMedicine
  const isExpiredSelection = ({ medicineId }) => isMedicineLotExpired(
    stockByMedicine.get(medicineId) || (acceptedMedicine?.medicineId === medicineId ? acceptedMedicine : null),
  )
  const hasExpiredSelection = !referring && releaseCart.some(isExpiredSelection)
  const expiredReceivedLot = !referring && isMedicineLotExpired(stockByMedicine.get(receivedReferral?.medicineId))
  const cart = referring ? referralCart : releaseCart.filter((line) => !isExpiredSelection(line))
  const catalogLoading = referring && !formulations && !catalogError
  const setCart = referring ? setReferralCart : setReleaseCart
  const singleMedicine = requiresReview && !referring
  const accepting = singleMedicine && (!acceptedMedicine || isMedicineLotExpired(acceptedLot) || changingStock)
  const releasing = !referring && !accepting
  const layoutClass = accepting ? 'bhc-stock-review-dialog' : 'bhc-compact-dispense-dialog'
  const catalog = (referring ? formulations || [] : inventory).filter((item) =>
    !requiresReview || normalize(item.name) === requestName)
  const byId = new Map(catalog.map((item) => [item.medicineId, item]))
  const options = (referring ? catalog : catalog.filter(hasUsableMedicineStock))
    .filter((item) => !cart.some((line) => line.medicineId === item.medicineId))
  const patientOptions = request.patientId
    ? [{ value: request.patientId, label: request.patientName }]
    : patients.map((patient) => ({
      value: patient.id,
      label: patient.name,
      description: [patient.accountCode, patient.barangay].filter(Boolean).join(' · '),
    }))
  const maximumFor = (item) => {
    if (referring) return referralQuantityLimit
    if (!item || !hasUsableMedicineStock(item)) return 0
    return accepting ? Math.min(referralQuantityLimit, item.stocks) : item.stocks
  }
  const selectionCanBeSubmitted = () => (referring || !releaseCart.some(isExpiredSelection))
    && (!accepting || confirmedStock) && cart.length > 0 && cart.every(({ medicineId, quantity }) => (
    Number.isInteger(Number(quantity)) && Number(quantity) >= 1 && Number(quantity) <= maximumFor(byId.get(medicineId))
  ))

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    if (!referring || formulations) return
    let active = true
    fetchPharmacyCatalog().then((rows) => {
      if (!active) return
      const catalogRows = uniqueFormulations(rows)
      setFormulations(catalogRows)
      const matches = catalogRows.filter((item) => matchesRequest(item, requestName, request.type, request.dosage))
      if (matches.length === 1) {
        setReferralCart([{ medicineId: matches[0].medicineId, quantity: request.quantity || 1 }])
      }
    }).catch((loadError) => {
      if (active) setCatalogError(getApiErrorMessage(loadError, 'Unable to load the CHO Pharmacy catalog. Try again.'))
    })
    return () => { active = false }
  }, [referring, formulations, requestName, request.quantity, request.type, request.dosage, catalogAttempt])

  const changeMode = (nextReferring) => {
    setReferring(nextReferring)
    setSelectedReferralName('')
    setError('')
    setCatalogError('')
  }

  const addMedicine = (selectedId) => {
    const selected = options.find((item) => item.medicineId === selectedId)
    if (cart.length >= maxItems || !selected) return
    if (!referring && !hasUsableMedicineStock(selected)) {
      setError('Choose an unexpired lot with usable stock.')
      return
    }
    const line = { medicineId: selectedId, quantity: singleMedicine ? request.quantity || 1 : 1 }
    setCart((current) => singleMedicine ? [line] : [...current, line])
    setConfirmedStock(false)
    setError('')
  }

  const submit = async (event) => {
    event.preventDefault()
    if (saving || !selectionCanBeSubmitted()) return
    const form = new FormData(event.currentTarget)
    const values = {
      patientId: Number(form.get('patient')),
      items: cart.map((line) => ({ ...line, quantity: Number(line.quantity) })),
      requestId: request.backendId,
      notes,
    }
    setSaving(true)
    setError('')
    try {
      if (referring) await onRefer(values)
      else if (accepting) {
        const line = values.items[0]
        await onAccept(request, byId.get(line.medicineId).backendId, line.quantity)
        setChangingStock(false)
        setConfirmedStock(false)
      } else await onRelease({ ...values, instructions })
    } catch (submitError) {
      setError(getApiErrorMessage(submitError, referring ? 'Unable to send the referral. Try again.' : 'Unable to save the cart. Check the available stock.'))
    } finally {
      setSaving(false)
    }
  }

  const medicinePicker = !expiredReceivedLot && (accepting || !singleMedicine) && (
    <BHCDispenseMedicinePicker key={referring ? 'referral' : 'stock'} options={options} referring={referring}
      loading={catalogLoading} disabled={saving || cart.length >= maxItems} selectingStock={accepting}
      requestedName={requiresReview ? request.medicineName : undefined}
      onNameChange={referring ? setSelectedReferralName : undefined} onAdd={addMedicine} />
  )

  return (
    <>
      <dialog ref={dialog} className={`mc-modal mc-modal-workflow bhc-dispense-dialog ${layoutClass}`}
        aria-labelledby="bhc-dispense-title"
        onCancel={(event) => { event.preventDefault(); if (!saving) onClose() }}>
        <header className="mc-modal-header">
          <h2 id="bhc-dispense-title">{referring ? 'Refer to CHO Pharmacist' : accepting ? 'Review and Accept BHC Stock' : 'Release Medicine to Patient'}</h2>
          <button className="mc-modal-close" type="button" disabled={saving} aria-label="Close medicine form" onClick={onClose}><X size={18} /></button>
        </header>
        <form ref={form} id="bhc-dispense-form" className="mc-modal-scroll department-form bhc-dispense-form" onSubmit={submit}>
          {(error || (referring && catalogError)) && <p className="patient-alert" role="alert">{error || catalogError}</p>}
          {hasNamedPatientMedicine(request.medicineName) && (
            <div className="bhc-dispense-request">
              <p>Requested: <strong>{medicineFormulationLabel({ name: request.medicineName, type: request.type, dosage: request.dosage })}</strong> · Quantity: {request.quantity}</p>
              {accepting && request.prescriptionUrl && (
                <button ref={prescriptionButton} className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={() => setShowPrescription(true)}>
                  <FileText size={16} aria-hidden="true" /> View Prescription
                </button>
              )}
            </div>
          )}
          <div className={accepting ? 'bhc-dispense-patient' : 'bhc-dispense-patient bhc-dispense-notes'}>
            <span aria-hidden="true">Patient</span>
            <SearchableReferralSelect name="patient" label="Patient" placeholder="Search patients…"
              items={patientOptions} defaultValue={request.patientId || ''} disabled={saving} required />
          </div>
          {accepting && medicinePicker}
          <section className="bhc-patient-medicine-cart" aria-labelledby="bhc-patient-cart-title">
            <div className="bhc-patient-cart-heading">
              <h3 id="bhc-patient-cart-title"><Pill size={17} aria-hidden="true" /> {singleMedicine ? 'BHC stock selection' : 'Medicine cart'}</h3>
              {!singleMedicine && <span>{cart.length} {cart.length === 1 ? 'medicine' : 'medicines'}</span>}
            </div>
            {hasExpiredSelection && (
              <div className="bhc-dispense-request" role="status">
                <p>{expiredReceivedLot
                  ? 'The stock lot recorded for this completed pharmacy referral has expired. Review the referral before releasing medicine.'
                  : singleMedicine ? 'The previous stock selection has expired. Select and confirm an unexpired lot.'
                    : 'A lot in the cart has expired. Clear the expired selection and check the remaining medicines before releasing.'}</p>
                {!singleMedicine && !expiredReceivedLot && (
                  <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={() => {
                    setReleaseCart((current) => current.filter((line) => !isExpiredSelection(line)))
                    setError('')
                  }}>Clear Expired Selection</button>
                )}
              </div>
            )}
            {!accepting && medicinePicker}
            {referring && catalogError && <button className="mc-modal-button mc-modal-secondary bhc-cho-catalog-retry" type="button" onClick={() => {
              setCatalogError('')
              setCatalogAttempt((attempt) => attempt + 1)
            }}>Retry catalog</button>}
            {cart.length ? (
              <ul className="bhc-patient-cart-lines">
                {cart.map(({ medicineId, quantity }) => {
                  const item = byId.get(medicineId)
                  const selected = item || (request.acceptedBhcMedicine?.medicineId === medicineId ? request.acceptedBhcMedicine : null)
                  const label = selected ? (referring ? medicineFormulationLabel(selected) : medicineLotLabel(selected)) : request.medicineName || 'Medicine'
                  const legacyReceipt = !referring && receivedReferral?.medicineId === medicineId
                  const locked = legacyReceipt || (singleMedicine && !accepting)
                  const maximum = maximumFor(item)
                  return (
                    <li key={medicineId}>
                      <div>
                        <strong>{label}</strong>
                        {!referring && <small className={Number(quantity) > maximum ? 'bhc-patient-cart-stock-error' : undefined}>
                          {maximum} available at your BHC{legacyReceipt ? ' · Completed pharmacy referral' : ''}
                        </small>}
                      </div>
                      <label>Quantity
                        <input type="number" min="1" max={maximum} step="1" value={quantity} aria-label={`Quantity for ${label}`}
                          onChange={(event) => {
                            setCart((current) => current.map((line) => line.medicineId === medicineId ? { ...line, quantity: event.target.value } : line))
                            setConfirmedStock(false)
                          }}
                          disabled={saving} readOnly={locked} required />
                      </label>
                      {!locked && <button type="button" className="mc-modal-button mc-modal-danger mc-modal-icon-button bhc-patient-cart-remove" aria-label={`Remove ${label}`} disabled={saving}
                        onClick={() => setCart((current) => current.filter((line) => line.medicineId !== medicineId))}><Trash2 size={16} aria-hidden="true" /></button>}
                    </li>
                  )
                })}
              </ul>
            ) : !expiredReceivedLot && <p className="bhc-patient-cart-hint">{accepting
              ? options.length ? 'Review the available forms and strengths against the prescription.' : `There is no usable BHC stock for ${request.medicineName}.`
              : !referring && !options.length ? 'No unexpired BHC stock is available.' : 'Add the medicines this patient needs.'}</p>}
            {accepting && cart.length > 0 && <label className="bhc-stock-confirmation">
              <input type="checkbox" checked={confirmedStock} disabled={saving} onChange={(event) => setConfirmedStock(event.target.checked)} />
              <span>I reviewed the prescription and confirmed the selected medicine with the patient.</span>
            </label>}
            {singleMedicine && !accepting && (
              <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={() => {
                setChangingStock(true)
                setError('')
              }}>Change Selected Stock</button>
            )}
            {referring && <p className="bhc-patient-cart-hint">CHO Pharmacy will check availability. Each medicine will have its own referral and tracking status.</p>}
          </section>
          {referring && !request.backendId && (
            <div className="bhc-cho-manual-review">
              <span>Medicine, type, or dosage missing?</span>
              <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving}
                onClick={() => setManualReview({
                  patientId: new FormData(form.current).get('patient') ?? '', medicineName: selectedReferralName,
                })}>
                Refer for Manual Review
              </button>
            </div>
          )}
          {releasing && <label>Instructions for this release
            <input value={instructions} onChange={(event) => setInstructions(event.target.value)} disabled={saving} placeholder="Follow the doctor's prescription" />
          </label>}
          {(releasing || !request.backendId) && <label className={referring ? 'bhc-dispense-notes' : undefined}>Notes
            <input name="notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={1000} disabled={saving} />
          </label>}
        </form>
        <footer className="mc-modal-actions">
          {referring && !initiallyReferring
            ? <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={() => changeMode(false)}>Back to release</button>
            : <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={onClose}>Cancel</button>}
          {!referring && !request.pharmacyRequest && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={() => changeMode(true)}>Refer to CHO Pharmacist</button>}
          <button className="mc-modal-button mc-modal-primary" type="submit" form="bhc-dispense-form" disabled={saving || !selectionCanBeSubmitted()}>
            {saving ? 'Saving…' : referring ? 'Send Referral' : accepting ? request.acceptedBhcMedicine ? 'Save Stock Selection' : 'Accept Request' : singleMedicine ? 'Release to Patient' : 'Save distribution'}
          </button>
        </footer>
      </dialog>
      {manualReview && (
        <BHCReferralReviewDialog patientId={manualReview.patientId} patients={patients}
          initialMedicineName={manualReview.medicineName}
          initialItems={referralCart.map(({ medicineId, quantity }) => {
            const item = byId.get(medicineId)
            return { name: item?.name || '', type: item?.type || '', dosage: item?.dosage || '', quantity }
          })}
          onClose={() => setManualReview(null)} onSend={onReferForReview} />
      )}
      {showPrescription && (
        <BHCRequestDetailsDialog title="Uploaded Prescription" context="Patient Medicine Distribution" requestCode={request.id}
          onClose={() => {
            setShowPrescription(false)
            requestAnimationFrame(() => prescriptionButton.current?.focus())
          }} className="bhc-prescription-review">
          <PrescriptionFilePreview requestId={request.backendId} hasPrescription />
        </BHCRequestDetailsDialog>
      )}
    </>
  )
}

export default BHCMedicineReleaseDialog
