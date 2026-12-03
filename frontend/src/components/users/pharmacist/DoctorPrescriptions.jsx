import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import { CheckCircle2, Eye, FileText, PackageCheck, Printer, UserRound, X } from 'lucide-react'
import { useRef, useState } from 'react'
import { dispensePrescription } from '../../../services/consultations'
import { getApiErrorMessage } from '../../../services/apiErrors'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import ClinicalDocumentDialog from '../shared/ClinicalDocumentDialog'
import MedicineCardList, { MedicineCardIdentity, MedicineCardText } from '../shared/MedicineCardList'

const stockDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' })
const displayDate = (value) => value ? new Date(value).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : '—'
const normalize = (value) => String(value || '').trim().toLowerCase()
const dosageForm = (value) => normalize(value).endsWith(' drops') ? 'drops' : normalize(value)

export default function DoctorPrescriptions({ prescriptions = [], inventory = [], onSaved }) {
  const showSuccessToast = useSuccessToast()
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [selectedLots, setSelectedLots] = useState({})
  const [confirmedSelection, setConfirmedSelection] = useState(false)
  const [saving, setSaving] = useState(null)
  const [error, setError] = useState('')
  const [selectedPrescriptionId, setSelectedPrescriptionId] = useState(null)
  const [stub, setStub] = useState(null)
  const register = useRef(null)
  const query = normalize(search)
  const today = stockDate.format(new Date())

  // This tab is for Prescription records created by a doctor's Consultation form.
  const consultationPrescriptions = prescriptions.filter((item) => item.consultation != null)
  const filtered = consultationPrescriptions.filter((item) =>
    (!status || Boolean(item.dispensed_at) === (status === 'dispensed')) &&
    [item.patient_name, item.medicine_name, item.doctor_name, item.code].some((value) => normalize(value).includes(query)),
  )
  const selectedPrescription = consultationPrescriptions.find((item) => item.id === selectedPrescriptionId) || null
  const relatedPrescriptions = selectedPrescription ? consultationPrescriptions.filter((item) =>
    String(item.consultation) === String(selectedPrescription.consultation),
  ) : []

  const matchingLots = selectedPrescription ? inventory.filter((lot) =>
    normalize(lot.name) === normalize(selectedPrescription.medicine_name) &&
    dosageForm(lot.type) === dosageForm(selectedPrescription.dosage) &&
    lot.stocks > 0 && (!lot.expiry || lot.expiry >= today),
  ) : []
  const selectedMedicineId = selectedPrescription ? selectedLots[selectedPrescription.id] : ''
  const chosenLot = matchingLots.find((lot) => String(lot.medicineId) === String(selectedMedicineId))
  const chosenStock = chosenLot
    ? matchingLots.filter((lot) => lot.medicineId === chosenLot.medicineId).reduce((total, lot) => total + lot.stocks, 0)
    : 0
  const stockIsEnough = Boolean(chosenLot && chosenStock >= selectedPrescription?.quantity)
  const hasEnoughMatchingStock = [...new Set(matchingLots.map((lot) => lot.medicineId))].some((medicineId) =>
    matchingLots.filter((lot) => lot.medicineId === medicineId).reduce((total, lot) => total + lot.stocks, 0) >= selectedPrescription?.quantity,
  )

  const resetListScroll = () => {
    if (register.current) register.current.scrollTop = 0
  }

  const openPrescription = (prescription) => {
    setSelectedLots((current) => ({ ...current, [prescription.id]: '' }))
    setConfirmedSelection(false)
    setError('')
    setSelectedPrescriptionId(prescription.id)
  }

  const closePrescription = () => {
    if (saving !== null) return
    setSelectedPrescriptionId(null)
    setConfirmedSelection(false)
    setError('')
  }

  const dispense = async () => {
    if (!selectedPrescription || selectedPrescription.dispensed_at || saving !== null || !stockIsEnough || !confirmedSelection) return
    setSaving(selectedPrescription.id)
    setError('')
    try {
      const updated = await dispensePrescription(selectedPrescription.id, Number(chosenLot.medicineId))
      await onSaved()
      setSelectedPrescriptionId(null)
      setConfirmedSelection(false)
      showSuccessToast(`${updated.quantity} unit(s) of ${updated.medicine_name} dispensed for ${updated.code}.`)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to dispense this prescription.'))
    } finally {
      setSaving(null)
    }
  }

  const columns = [
    { label: 'Patient', render: (item) => <MedicineCardIdentity icon={UserRound} value={item.patient_name} detail={item.code} /> },
    { label: 'Prescription', render: (item) => <MedicineCardText value={item.medicine_name} detail={[item.dosage, item.dose, `Qty: ${item.quantity}`].filter(Boolean).join(' · ')} emphasized /> },
    { label: 'Prescribed By', render: (item) => <MedicineCardText value={item.doctor_name || '—'} detail={displayDate(item.created_at)} /> },
    { label: 'PhilHealth', render: (item) => <MedicineCardText value={item.philhealth_status || 'None'} detail={item.philhealth_id || 'ID not provided'} /> },
    { label: 'Status', render: (item) => (
      <div className="pharma-prescription-status-cell">
        <StatusBadge status={item.dispensed_at ? 'Dispensed' : 'Pending dispensing'} />
        {item.dispensed_at && <small>{displayDate(item.dispensed_at)}</small>}
      </div>
    ) },
    {
      label: 'Actions',
      render: (item) => (
        <div className="cho-request-actions">
          <button className="request-view-button" type="button" onClick={() => openPrescription(item)}>
            <Eye size={13} aria-hidden="true" />View
          </button>
          {item.dispensed_at ? (
            <button className="request-approve-button" type="button" onClick={() => setStub(item)}>
              <FileText size={13} aria-hidden="true" />View Stub
            </button>
          ) : (
            <button className="request-approve-button" type="button" disabled={saving !== null} onClick={() => openPrescription(item)}>
              <PackageCheck size={13} aria-hidden="true" />Dispense
            </button>
          )}
        </div>
      ),
    },
  ]

  return (
    <section className="pharma-prescription-list" aria-label="Doctor prescriptions">
      <BHCFilterToolbar placeholder="Search patient, medicine, or stub code..." value={search} onSearch={(value) => { setSearch(value); resetListScroll() }} active={Boolean(status || search)}>
        <label>
          Status
          <select value={status} onChange={(event) => { setStatus(event.target.value); resetListScroll() }}>
            <option value="pending">Pending dispensing</option>
            <option value="dispensed">Dispensed</option>
            <option value="">All prescriptions</option>
          </select>
        </label>
        <button type="button" onClick={() => { setSearch(''); setStatus(''); resetListScroll() }}>Reset Filters</button>
      </BHCFilterToolbar>
      {error && !selectedPrescription && <p role="alert" className="patient-alert">{error}</p>}
      <p className="pharma-request-result-count" role="status">{filtered.length} {filtered.length === 1 ? 'prescription' : 'prescriptions'}</p>
      <MedicineCardList title="Doctor Prescriptions" columns={columns} rows={filtered} listRef={register}>
        {!filtered.length && <p role="status">{consultationPrescriptions.length ? 'No prescriptions match this view.' : 'No doctor consultation prescriptions have been generated.'}</p>}
      </MedicineCardList>

      {selectedPrescription && (
        <div className="patient-modal-backdrop" role="presentation">
          <section aria-modal="true" role="dialog" className="mc-modal mc-modal-workflow patient-modal pharma-request-view" aria-labelledby="pharma-doctor-prescription-title">
            <header className="mc-modal-header">
              <div>
                <span className="pharma-form-eyebrow">City Health Office · Pharmacy</span>
                <h2 id="pharma-doctor-prescription-title">Doctor Prescription</h2>
                <p className="pharma-request-meta">
                  <span>{selectedPrescription.code}</span>
                  <StatusBadge status={selectedPrescription.dispensed_at ? 'Dispensed' : 'Pending dispensing'} />
                </p>
              </div>
              <button className="mc-modal-close" type="button" aria-label="Close prescription details" disabled={saving !== null} onClick={closePrescription}>
                <X size={18} />
              </button>
            </header>
            <div className="mc-modal-scroll pharma-request-sheet pharma-doctor-prescription-sheet">
              <div className="pharma-doctor-prescription-layout">
                <section className="pharma-doctor-prescription-preview">
                  <h3><FileText size={15} aria-hidden="true" />Prescription (Generated)</h3>
                  <div className="pharma-doctor-prescription-preview-toolbar">
                    <span>{selectedPrescription.code}</span>
                    <span>From consultation form</span>
                    <button type="button" aria-label="Print generated prescription" onClick={() => setStub(selectedPrescription)}><Printer size={15} /></button>
                  </div>
                  <div className="pharma-doctor-prescription-preview-stage">
                    <article className="pharma-doctor-prescription-paper">
                      <header>
                        <strong>MediCENA</strong>
                        <span>City Health Office</span>
                        <span>Lucena City, Quezon</span>
                        <h4>PRESCRIPTION</h4>
                      </header>
                      <div className="pharma-doctor-prescription-paper-meta">
                        <span>Prescription No.<b>{selectedPrescription.code}</b></span>
                        <span>Date<b>{displayDate(selectedPrescription.created_at)}</b></span>
                      </div>
                      <div className="pharma-doctor-prescription-paper-patient">
                        <span>Patient</span><strong>{selectedPrescription.patient_name || 'Not recorded'}</strong>
                      </div>
                      <div className="pharma-doctor-prescription-paper-rx">
                        <span aria-hidden="true">℞</span>
                        <div>
                          <strong>{selectedPrescription.medicine_name}</strong>
                          <span>{selectedPrescription.dosage} · {selectedPrescription.dose}</span>
                          <span>{selectedPrescription.frequency}</span>
                          <span>Duration: {selectedPrescription.duration}</span>
                          <span>Quantity: {selectedPrescription.quantity}</span>
                        </div>
                      </div>
                      <footer>
                        <span>Prescribed by</span>
                        <strong>{selectedPrescription.doctor_name || 'Not recorded'}</strong>
                      </footer>
                    </article>
                  </div>
                </section>

                <div className="mc-modal-workflow-column pharma-doctor-prescription-details">
                  <section>
                    <h3>Patient &amp; Prescriber</h3>
                    <dl>
                      <div><dt>Patient</dt><dd>{selectedPrescription.patient_name || 'Not recorded'}</dd></div>
                      <div><dt>Consultation</dt><dd>{selectedPrescription.consultation ? `CONS-${String(selectedPrescription.consultation).padStart(6, '0')}` : 'Not recorded'}</dd></div>
                      <div><dt>PhilHealth Status</dt><dd>{selectedPrescription.philhealth_status || 'None'}</dd></div>
                      <div><dt>PhilHealth ID</dt><dd>{selectedPrescription.philhealth_id || 'Not provided'}</dd></div>
                      <div><dt>Doctor</dt><dd>{selectedPrescription.doctor_name || 'Not recorded'}</dd></div>
                      <div><dt>Prescription Date</dt><dd>{displayDate(selectedPrescription.created_at)}</dd></div>
                    </dl>
                  </section>
                  {relatedPrescriptions.length > 1 && <section>
                    <h3>Medicines in this consultation</h3>
                    <div className="pharma-doctor-prescription-items" role="group" aria-label="Medicines in this consultation">
                      {relatedPrescriptions.map((item) => <button key={item.id} type="button" aria-pressed={item.id === selectedPrescription.id}
                        disabled={saving !== null} onClick={() => openPrescription(item)}>
                        <span><strong>{item.medicine_name}</strong><small>{item.dosage} · {item.dose} · Qty {item.quantity}</small></span>
                        <small>{item.dispensed_at ? 'Dispensed' : 'Pending'}</small>
                      </button>)}
                    </div>
                  </section>}
                  <section className="pharma-referred-medicine">
                    <h3>Prescription from Doctor Consultation</h3>
                    <dl>
                      <div><dt>Medicine</dt><dd>{selectedPrescription.medicine_name}</dd></div>
                      <div><dt>Dosage Form</dt><dd>{selectedPrescription.dosage}</dd></div>
                      <div><dt>Dose / Strength</dt><dd>{selectedPrescription.dose}</dd></div>
                      <div><dt>Frequency</dt><dd>{selectedPrescription.frequency}</dd></div>
                      <div><dt>Duration</dt><dd>{selectedPrescription.duration}</dd></div>
                      <div><dt>Quantity</dt><dd>{selectedPrescription.quantity} unit(s)</dd></div>
                    </dl>
                  </section>
                  {!selectedPrescription.dispensed_at && (
                    <section className="pharma-patient-stock">
                      <h3>Available CHO Stock</h3>
                      {matchingLots.length ? (
                        <>
                          <label>
                            <span>Medicine strength / batch</span>
                            <select value={selectedMedicineId || ''} disabled={saving !== null} onChange={(event) => {
                              setSelectedLots((current) => ({ ...current, [selectedPrescription.id]: event.target.value }))
                              setConfirmedSelection(false)
                              setError('')
                            }}>
                              <option value="">Select matching stock</option>
                              {[...new Map(matchingLots.map((lot) => [String(lot.medicineId), lot])).values()].map((lot) => {
                                const available = matchingLots.filter((item) => item.medicineId === lot.medicineId).reduce((total, item) => total + item.stocks, 0)
                                return <option key={lot.medicineId} value={lot.medicineId} disabled={available < selectedPrescription.quantity}>
                                  {[lot.name, lot.dosage, lot.batch || 'No batch', `${available} available`].filter(Boolean).join(' · ')}
                                </option>
                              })}
                            </select>
                          </label>
                          {chosenLot && <label className="pharma-stock-confirmation">
                            <input type="checkbox" checked={confirmedSelection} disabled={saving !== null || !stockIsEnough}
                              onChange={(event) => setConfirmedSelection(event.target.checked)} />
                            <span>I reviewed the prescription and confirmed this medicine and strength.</span>
                          </label>}
                          {!hasEnoughMatchingStock &&
                            <p role="status">There is not enough usable CHO stock for this prescription.</p>}
                        </>
                      ) : <p role="status">No usable CHO stock matches this prescribed medicine and dosage form.</p>}
                      {error && <p className="patient-alert" role="alert">{error}</p>}
                    </section>
                  )}
                  {selectedPrescription.dispensed_at && (
                    <section>
                      <h3>Dispensing</h3>
                      <dl><div><dt>Dispensed On</dt><dd>{displayDate(selectedPrescription.dispensed_at)}</dd></div></dl>
                    </section>
                  )}
                </div>
              </div>
            </div>
            <footer className="mc-modal-actions">
              <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving !== null} onClick={closePrescription}><X size={15} />Close</button>
              {!selectedPrescription.dispensed_at && <button className="mc-modal-button mc-modal-primary" type="button"
                disabled={saving !== null || !stockIsEnough || !confirmedSelection} onClick={dispense}>
                <CheckCircle2 size={15} />{saving === selectedPrescription.id ? 'Dispensing…' : 'Dispense Prescription'}
              </button>}
            </footer>
          </section>
        </div>
      )}
      {stub && <ClinicalDocumentDialog prescription={stub} onClose={() => setStub(null)} />}
    </section>
  )
}
