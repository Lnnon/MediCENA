import { useEffect, useId, useRef } from 'react'
import { ClipboardCheck, FileText, HeartPulse, Pill, UserRound, X } from 'lucide-react'
import StatusBadge from '../shared/StatusBadge'
import './DocClinicalRecordDialog.css'

const dateTime = (value) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleString('en-PH', {
  timeZone: 'Asia/Manila', year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
}) : 'Not recorded'
const dateOnly = (value) => value && !Number.isNaN(Date.parse(value)) ? new Date(value).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium' }) : 'Not recorded'
const present = (value) => value !== undefined && value !== null && value !== '' && value !== 'Not set'
const metrics = [
  ['blood_pressure', 'Blood pressure', 'mmHg'], ['temperature', 'Temperature', '°C'],
  ['oxygen_saturation', 'Oxygen saturation', '%'], ['cardiac_rate', 'Heart rate', 'bpm'],
  ['respiration_rate', 'Respiratory rate', 'breaths/min'], ['weight', 'Weight', 'kg'], ['height', 'Height', 'cm'],
]

function Fields({ values, className = '' }) {
  return <dl className={'doc-clinical-fields ' + className}>{values.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{present(value) ? value : 'Not recorded'}</dd></div>)}</dl>
}

function Panel({ title, Icon = FileText, children, className = '' }) {
  return <section className={'doc-clinical-panel ' + className}><h3><Icon size={17} aria-hidden="true" />{title}</h3><div className="doc-clinical-panel-body">{children}</div></section>
}

function VitalReading({ source, record, latest = false }) {
  return <article className={'doc-clinical-vital-card ' + source}>
    <header><h4><HeartPulse size={16} aria-hidden="true" />{source.toUpperCase()} vital signs{latest ? ' · Latest' : ''}</h4><p>{dateTime(record.recorded_at)}</p><small>Recorded by: {record.recorded_by_name || 'Not recorded'}</small></header>
    <Fields values={metrics.map(([key, label, unit]) => [label, present(record[key]) ? record[key] + ' ' + unit : null])} />
  </article>
}

function VitalSigns({ referral, stacked = false }) {
  const history = referral.vitalSignHistory || []
  const original = {
    id: 'original', source: 'bhc', recorded_at: referral.date, recorded_by_name: referral.referredBy,
    blood_pressure: referral.bp, temperature: referral.temperature, oxygen_saturation: referral.o2sat,
    cardiac_rate: referral.cardiacRate, respiration_rate: referral.respirationRate, weight: referral.weight, height: referral.height,
  }
  const sources = referral.isWalkIn ? ['opd'] : ['bhc', 'opd']
  return <section className={'doc-clinical-vitals ' + (stacked || referral.isWalkIn ? 'stacked' : '')} aria-label={referral.isWalkIn ? 'OPD vital signs' : 'BHC and OPD vital signs'}>
    {sources.map((source) => {
      const readings = history.filter((record) => record.source?.toLowerCase() === source)
        .sort((a, b) => (Date.parse(b.recorded_at) || 0) - (Date.parse(a.recorded_at) || 0))
      if (source === 'bhc' && !readings.length && metrics.some(([key]) => present(original[key]))) readings.push(original)
      return <section key={source} aria-label={source.toUpperCase() + ' vital signs'}>
        {readings.length ? <VitalReading source={source} record={readings[0]} latest />
          : <div className={'doc-clinical-vital-card ' + source}><header><h4>{source.toUpperCase()} vital signs</h4></header><p className="doc-clinical-empty">No {source.toUpperCase()} vital signs recorded.</p></div>}
        {readings.length > 1 && <details className="doc-clinical-vital-history"><summary>Previous {source.toUpperCase()} readings ({readings.length - 1})</summary>
          {readings.slice(1).map((record, index) => <VitalReading key={record.id || index} source={source} record={record} />)}
        </details>}
      </section>
    })}
  </section>
}

const normalizeRecord = (record) => ({
  ...record,
  doctorName: record.doctorName || record.doctor_name || (typeof record.doctor === 'string' ? record.doctor : ''),
  doctorLicense: record.doctorLicense || record.doctor_license,
  consultedAt: record.consultedAt || record.consulted_at,
  treatmentPlan: record.treatmentPlan || record.treatment_plan,
  certificatePurpose: record.certificatePurpose || record.certificate_purpose,
  certificateRecommendations: record.certificateRecommendations || record.certificate_recommendations,
  certificateIssuedAt: record.certificateIssuedAt || record.certificate_issued_at,
  prescriptions: Array.isArray(record.prescriptions) ? record.prescriptions : [],
})

function ConsultationRecord({ record, referral, onPrescription, onCertificate }) {
  const snapshot = { ...referral, consultationRecord: record }
  return <div className="doc-clinical-consultation-content">
    <div className="doc-clinical-visit-meta"><strong>{record.doctorName || 'Physician not recorded'}</strong><span>{dateTime(record.consultedAt)}</span>
      {record.doctorLicense && <small>License No. {record.doctorLicense}</small>}</div>
    <Panel title="Doctor’s Notes" Icon={ClipboardCheck}>
      <Fields className="doc-clinical-notes" values={[
        ['Subjective', record.subjective], ['Objective', record.objective], ['Assessment', record.assessment],
        ["Doctor’s Diagnosis", record.diagnosis], ['Plan / Orders', record.treatmentPlan], ['Outcome', record.disposition],
      ]} />
    </Panel>
    <Panel title="Prescriptions" Icon={Pill}>
      {record.prescriptions.length ? <>
        <div className="doc-clinical-prescriptions">{record.prescriptions.map((item, index) => <article key={item.id || index} className="doc-clinical-medicine">
          <header><div><h4>{item.medicine_name}</h4><span>{[item.dose, item.dosage].filter(Boolean).join(' · ')}</span></div><StatusBadge status={item.dispensed_at ? 'Dispensed' : 'Pending pharmacy review'} /></header>
          <Fields values={[
            ['Prescription reference', item.code], ['Dose / strength', item.dose], ['Dosage form', item.dosage],
            ['Frequency', item.frequency], ['Duration', item.duration], ['Quantity', item.quantity],
            ['Issued', dateTime(item.created_at)], ...(item.dispensed_at ? [['Dispensed', dateTime(item.dispensed_at)]] : []),
          ]} />
        </article>)}</div>
        {onPrescription && <button type="button" className="mc-modal-button mc-modal-secondary" onClick={() => onPrescription(snapshot)}><Pill size={15} aria-hidden="true" />View Prescription</button>}
      </> : <p className="doc-clinical-empty">No prescriptions recorded for this consultation.</p>}
    </Panel>
    {(record.certificatePurpose || record.certificateRecommendations) && <Panel title="Medical Certificate">
      <Fields values={[
        ['Purpose', record.certificatePurpose], ['Recommendations / rest period', record.certificateRecommendations],
        ['Issued', dateTime(record.certificateIssuedAt)],
      ]} />
      {record.certificatePurpose && onCertificate && <button type="button" className="mc-modal-button mc-modal-secondary" onClick={() => onCertificate(snapshot)}><FileText size={15} aria-hidden="true" />View Certificate</button>}
    </Panel>}
  </div>
}

export default function DocClinicalRecordDialog({ referral, statusLabel, onClose, onPrescription, onCertificate, actions }) {
  const dialog = useRef(null)
  const titleId = useId()
  const completed = referral.status === 'completed'
  const records = (referral.consultationHistory?.length ? referral.consultationHistory
    : referral.consultationRecord ? [referral.consultationRecord] : referral.consultationDetails || [])
    .map(normalizeRecord).sort((a, b) => (Date.parse(b.consultedAt) || 0) - (Date.parse(a.consultedAt) || 0))

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => { element.close(); previousFocus?.focus() }
  }, [])

  const context = <div className="doc-clinical-context">
    <Panel title="Patient Information" Icon={UserRound}><Fields values={[
      ['Patient name', referral.patient], ['Age / Sex', [typeof referral.age === 'number' ? referral.age + ' years old' : referral.age, referral.sex].filter(Boolean).join(' / ')],
      ['Birth date', dateOnly(referral.birthDate)], ['Contact number', referral.contactNumber], ['Barangay', referral.barangay],
      ['Purok', referral.purokName], ['PhilHealth status', referral.philhealthStatus], ['PhilHealth ID', referral.philhealthId],
    ]} /></Panel>
    <Panel title={referral.isWalkIn ? 'Walk-in Visit Details' : 'Referral Details'}><Fields values={referral.isWalkIn ? [
      ['Visit reference', referral.code], ['Checked in', dateTime(referral.date)], ['Visit source', referral.referredFrom],
      ['Recorded by', referral.referredBy], ['Assigned doctor', referral.assignedDoctor],
      ['Specialty', referral.specialty], ['Reason for visit', referral.chiefComplaint],
    ] : [
      ['Referral reference', referral.code], ['Referred', dateTime(referral.date)], ['Referred from', referral.referredFrom],
      ['Referred by', referral.referredBy], ['Receiving office', referral.referredTo], ['Assigned doctor', referral.assignedDoctor],
      ['Specialty', referral.specialty], ['Chief complaint', referral.chiefComplaint], ['BHC medical history', referral.medicalHistory],
      ['eKonsult encounter', referral.ekonsultEncounter], ['Visit number', referral.visitNumber], ['Profiled at BHS', referral.profiledAtBhs],
      ['Other diagnosis', referral.otherDiagnosis], ['Call taken by', referral.callTakenBy],
    ]} /></Panel>
  </div>

  return <dialog ref={dialog} className="mc-modal mc-modal-workflow doc-clinical-record-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="mc-modal-header"><div><span>{completed ? 'Completed consultation' : referral.isWalkIn ? 'OPD walk-in' : 'Patient referral'}</span><h2 id={titleId}>{completed ? 'Consultation Record' : referral.isWalkIn ? 'Walk-in Visit' : 'Referral Details'}</h2><p>{referral.patient} · {referral.code}</p></div>
      <div className="doc-clinical-heading-actions"><StatusBadge status={statusLabel || referral.status} /><button type="button" className="mc-modal-close" aria-label="Close record view" onClick={onClose}><X size={18} /></button></div>
    </header>
    <div className="mc-modal-scroll doc-clinical-record-body">
      {completed ? <div className="doc-clinical-completed-layout">
        <section className="doc-clinical-consultation-records" aria-label="Saved consultation records">
          {records.length ? records.map((record, index) => records.length === 1
            ? <ConsultationRecord key={record.id || index} record={record} referral={referral} onPrescription={onPrescription} onCertificate={onCertificate} />
            : <details key={record.id || index} className="doc-clinical-visit" open={index === 0}><summary><span>{index === 0 ? 'Latest consultation' : 'Previous consultation'}</span><strong>{dateTime(record.consultedAt)}</strong><span>{record.doctorName}</span></summary>
              <ConsultationRecord record={record} referral={referral} onPrescription={onPrescription} onCertificate={onCertificate} />
            </details>) : <p className="doc-clinical-empty">No saved consultation record is available for this referral.</p>}
        </section>
        <aside className="doc-clinical-reference">{context}<VitalSigns referral={referral} stacked /></aside>
      </div> : <><VitalSigns referral={referral} />{context}</>}
    </div>
    <footer className="mc-modal-actions"><button type="button" className="mc-modal-button mc-modal-secondary" onClick={onClose}>Close</button>{actions}</footer>
  </dialog>
}
