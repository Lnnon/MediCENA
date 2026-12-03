import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeft, Printer, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import './ClinicalDocuments.css'

const consultationTimeZone = 'Asia/Manila'
const printDateFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: consultationTimeZone,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-PH', { dateStyle: 'long', timeZone: consultationTimeZone }) : 'Not recorded'

function getClinicalPrintTitle(patient, consultedAt, prescriptionSheet) {
  const name = patient?.replace(/[\p{Cc}\s<>:"/\\|?*]+/gu, '_').replace(/^[._]+|[._]+$/g, '') || 'Patient'
  const prefix = `${name}_medicena_${prescriptionSheet ? 'prescription_' : ''}`
  const date = new Date(consultedAt)
  if (!consultedAt || Number.isNaN(date.getTime())) return `${prefix}date-unavailable`

  const { year, month, day } = Object.fromEntries(printDateFormat.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${prefix}${year}-${month}-${day}`
}

export default function ClinicalDocumentDialog({ referral, consultation, prescription, prescriptionSheet = false, onClose, onBack, isSaving = false, saveError = '', pending = false, onRetrySave }) {
  const dialog = useRef(null)
  const previousPageTitle = useRef(null)
  const titleId = useId()
  const isCertificate = !prescription && !prescriptionSheet
  const title = isCertificate ? 'Medical Certificate' : 'Prescription'
  const prescribedMedicines = prescriptionSheet ? consultation?.prescriptions || [] : prescription ? [prescription] : []
  const firstPrescription = prescribedMedicines[0]
  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    const restorePageTitle = () => {
      if (previousPageTitle.current === null) return
      document.title = previousPageTitle.current
      previousPageTitle.current = null
    }
    window.addEventListener('afterprint', restorePageTitle)
    element.showModal()
    return () => {
      window.removeEventListener('afterprint', restorePageTitle)
      restorePageTitle()
      element.close()
      previousFocus?.focus()
    }
  }, [])
  const patient = prescription?.patient_name || referral?.patient
  const facility = prescription?.facility_name || consultation?.prescriptions?.[0]?.facility_name || referral?.referredTo
  const code = prescriptionSheet ? referral?.code : prescription?.code || `MC-${String(consultation?.id).padStart(6, '0')}`
  const issuedAt = prescriptionSheet ? consultation?.consultedAt : prescription?.created_at || consultation?.certificateIssuedAt

  const printDocument = () => {
    previousPageTitle.current ??= document.title
    document.title = getClinicalPrintTitle(patient, consultation?.consultedAt || issuedAt, !isCertificate)
    window.print()
  }

  return createPortal(<dialog ref={dialog} className="mc-modal clinical-document-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); if (!isSaving) onClose() }}>
    <header className="mc-modal-header"><h2>{title}</h2><button className="mc-modal-close" type="button" aria-label="Close clinical document" disabled={isSaving} onClick={onClose}><X size={18} /></button></header>
    {(isSaving || saveError) && <div className="clinical-document-save-state" role={saveError ? 'alert' : 'status'}>
      <span>{isSaving ? 'Saving prescription…' : saveError}</span>
      {saveError && onRetrySave && <button className="mc-modal-button mc-modal-secondary" type="button" onClick={onRetrySave}>Retry Save</button>}
    </div>}
    <article className={`clinical-document ${isCertificate ? 'certificate' : 'prescription'}`}>
      <header><strong>Republic of the Philippines</strong><p>{facility || 'City Health Office'}</p><span>Lucena City, Quezon</span><h1 id={titleId}>{title}</h1></header>
      <div className="clinical-document-reference"><span>{prescriptionSheet ? 'Referral' : 'Document No.'} <b>{code}</b></span><span>Date: {formatDate(issuedAt)}</span></div>
      {isCertificate ? <>
        <h2>TO WHOM IT MAY CONCERN:</h2>
        <p>This is to certify that <strong>{patient}</strong>, {referral.age} years old, {referral.sex}, residing in <strong>{referral.barangay}</strong>, was examined on <strong>{formatDate(consultation.consultedAt)}</strong>.</p>
        <section><h3>Diagnosis</h3><p>{consultation.diagnosis}</p></section>
        <section><h3>Recommendations</h3><p>{consultation.certificateRecommendations || 'No additional recommendations recorded.'}</p></section>
        <p>This certificate is issued upon the patient's request for <strong>{consultation.certificatePurpose}</strong>.</p>
        <div className="clinical-document-signature"><strong>{consultation.doctorName}</strong><span>Attending Physician</span><span>License No.: {consultation.doctorLicense || '________________'}</span><span>Signature: ____________________________</span></div>
      </> : <>
        <dl className="clinical-document-patient">
          <div><dt>Patient</dt><dd>{patient}</dd></div>
          {!prescriptionSheet && <div><dt>Referral</dt><dd>{referral?.code || firstPrescription?.referral_code || 'Not recorded'}</dd></div>}
          {referral && <div><dt>Age / Sex</dt><dd>{[referral.age, referral.sex].filter((value) => value !== undefined && value !== null && value !== '').join(' / ') || 'Not recorded'}</dd></div>}
          {referral?.barangay && <div><dt>Address / Barangay</dt><dd>{referral.barangay}</dd></div>}
          {firstPrescription?.philhealth_id && <div><dt>PhilHealth ID</dt><dd>{firstPrescription.philhealth_id}</dd></div>}
        </dl>
        <div className="clinical-prescription-list">
          <span className="clinical-prescription-symbol" aria-hidden="true">℞</span>
          <ul aria-label="Prescribed medicines">
            {prescribedMedicines.map((item) => (
              <li key={item.id || item.code} className="clinical-prescription-item">
                <div>
                  <h2>{item.medicine_name} <span>{item.dose} · <span className="clinical-prescription-form">{item.dosage}</span></span></h2>
                  <dl>
                    <div><dt>Frequency</dt><dd>{item.frequency}</dd></div>
                    <div><dt>Duration</dt><dd>{item.duration}</dd></div>
                    <div><dt>Quantity</dt><dd>{item.quantity}</dd></div>
                  </dl>
                  {item.dispensed_at && <p className="clinical-prescription-dispensed">Dispensed: {formatDate(item.dispensed_at)}</p>}
                </div>
                {item.code && <div className="clinical-prescription-code">
                  <QRCodeSVG value={item.code} size={88} marginSize={4} title={'Prescription ' + item.code} />
                  <small>{item.code}</small>
                </div>}
              </li>
            ))}
          </ul>
        </div>
        <div className="clinical-document-signature clinical-prescription-signature">
          <span className="clinical-prescription-signature-line">Physician’s signature</span>
          <strong>{consultation?.doctorName || firstPrescription?.doctor_name}</strong>
          <span>License No. {consultation?.doctorLicense || '________________'}</span>
        </div>
        <div className="clinical-document-collection"><p>Present this prescription to the pharmacy for review and dispensing.</p></div>
      </>}
      <footer>MediCENA · {code}</footer>
    </article>
    <div className="mc-modal-actions clinical-document-toolbar">{onBack && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isSaving} onClick={onBack}><ArrowLeft size={16} />Edit Prescription</button>}<button className="mc-modal-button mc-modal-secondary" type="button" disabled={isSaving} onClick={onClose}><X size={16} />Close</button><button className="mc-modal-button mc-modal-primary" type="button" disabled={isSaving || pending} onClick={printDocument}><Printer size={16} />Print / Save PDF</button></div>
  </dialog>, document.body)
}
