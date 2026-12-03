import { useEffect, useId, useRef, useState } from 'react'
import { ClipboardList, FileClock, MapPin, Package, Pencil, Pill, ShieldCheck, UserRound, X } from 'lucide-react'
import StatusBadge from '../shared/StatusBadge'
import VitalSignHistory from '../shared/VitalSignHistory'
import './BHCPatientDetailsDialog.css'

const tabs = [
  ['information', 'Patient Information'],
  ['referrals', 'Referrals'],
  ['medicines', 'Medicines Received'],
]

function DetailFields({ fields }) {
  return <dl className="bhc-patient-detail-fields">{fields.map(([label, value]) => (
    <div key={label}>
      <dt>{label}</dt>
      <dd data-preserve-case={label === 'Username' ? '' : undefined}>{value === '' || value == null ? 'Not provided' : value}</dd>
    </div>
  ))}</dl>
}

function EmptyDetails({ icon, title, children }) {
  return <div className="bhc-patient-detail-empty">
    {icon}
    <div><strong>{title}</strong><p>{children}</p></div>
  </div>
}

export default function BHCPatientDetailsDialog({ patient, referral, referralsLoaded, referralError, onClose, onEdit }) {
  const dialogRef = useRef(null)
  const tabRefs = useRef({})
  const contentRef = useRef(null)
  const id = useId()
  const [activeTab, setActiveTab] = useState('information')
  const distributions = patient.medicineDistributions || []
  const location = [patient.barangay, patient.purokName].filter(Boolean).join(' · ')
  const initials = patient.name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join('')

  useEffect(() => {
    const dialog = dialogRef.current
    const previousFocus = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  const selectTab = (key) => {
    setActiveTab(key)
    if (contentRef.current) contentRef.current.scrollTop = 0
  }

  const handleTabKeyDown = (event, index) => {
    let nextIndex
    if (event.key === 'ArrowRight') nextIndex = (index + 1) % tabs.length
    else if (event.key === 'ArrowLeft') nextIndex = (index + tabs.length - 1) % tabs.length
    else if (event.key === 'Home') nextIndex = 0
    else if (event.key === 'End') nextIndex = tabs.length - 1
    else return
    event.preventDefault()
    const [key] = tabs[nextIndex]
    selectTab(key)
    tabRefs.current[key]?.focus()
  }

  return <dialog
    ref={dialogRef}
    className="mc-modal bhc-patient-details-dialog bhc-patient-tabbed-dialog"
    aria-labelledby={`${id}-title`}
    onCancel={(event) => { event.preventDefault(); onClose() }}
  >
    <header className="mc-modal-header">
      <h2 id={`${id}-title`}>Patient Details</h2>
      <button className="mc-modal-close" type="button" autoFocus aria-label="Close patient details" onClick={onClose}><X size={18} /></button>
    </header>

    <div className="bhc-patient-detail-identity">
      <span className="bhc-patient-detail-avatar" aria-hidden="true">{initials}</span>
      <div>
        <h3>{patient.name}</h3>
        <p>{patient.age} · {patient.gender}</p>
        {location && <p className="bhc-patient-detail-location"><MapPin size={14} aria-hidden="true" />{location}</p>}
      </div>
    </div>

    <div className="bhc-patient-detail-tabs" role="tablist" aria-label="Patient detail sections">
      {tabs.map(([key, label], index) => <button
        key={key}
        ref={(element) => { tabRefs.current[key] = element }}
        type="button"
        role="tab"
        id={`${id}-${key}-tab`}
        aria-controls={`${id}-${key}-panel`}
        aria-selected={activeTab === key}
        tabIndex={activeTab === key ? 0 : -1}
        onClick={() => selectTab(key)}
        onKeyDown={(event) => handleTabKeyDown(event, index)}
      >{label}</button>)}
    </div>

    <div ref={contentRef} className="bhc-patient-detail-content">
      <div role="tabpanel" id={`${id}-information-panel`} aria-labelledby={`${id}-information-tab`} hidden={activeTab !== 'information'}>
        <div className="bhc-patient-detail-grid">
          <section className="bhc-patient-detail-section">
            <h3><UserRound size={17} aria-hidden="true" />Personal &amp; Contact Information</h3>
            <DetailFields fields={[
              ['Birth Date', patient.birthDate], ['Civil Status', patient.civilStatus],
              ['Contact Number', patient.contactNumber], ['Username', patient.username],
            ]} />
          </section>
          <section className="bhc-patient-detail-section">
            <h3><MapPin size={17} aria-hidden="true" />Address</h3>
            <DetailFields fields={[
              ['Province', patient.province], ['City', patient.municipality],
              ['Barangay', patient.barangay], ['Purok', patient.purokName],
            ]} />
          </section>
          <section className="bhc-patient-detail-section bhc-patient-detail-wide">
            <h3><ShieldCheck size={17} aria-hidden="true" />PhilHealth Information</h3>
            <DetailFields fields={[
              ['Membership Status', patient.philHealthStatus], ['PhilHealth ID', patient.philHealthId],
            ]} />
          </section>
        </div>
      </div>

      <div role="tabpanel" id={`${id}-referrals-panel`} aria-labelledby={`${id}-referrals-tab`} hidden={activeTab !== 'referrals'}>
        <div className="bhc-patient-detail-stack">
          {referralError && <p className="bhc-patient-detail-error" role="alert">{referralError}</p>}
          <section className="bhc-patient-detail-section">
            <h3><FileClock size={17} aria-hidden="true" />Latest Referral</h3>
            {referral ? <DetailFields fields={[
              ['Referral Code', referral.code], ['Status', <StatusBadge status={referral.status} />],
              ['Reason', referral.chiefComplaint], ['Assigned Doctor', referral.assignedDoctor],
              ['Recorded Date', referral.date ? new Date(referral.date).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : null],
            ]} /> : referralError ? <EmptyDetails icon={<ClipboardList size={24} aria-hidden="true" />} title="Referral details unavailable">The patient information remains available. Please try again later.</EmptyDetails>
              : !referralsLoaded ? <p className="bhc-patient-detail-loading" role="status">Loading referral details…</p>
                : <EmptyDetails icon={<ClipboardList size={24} aria-hidden="true" />} title="No referral recorded">The latest referral will appear here.</EmptyDetails>}
          </section>
          {referral && <>
            <section className="bhc-patient-detail-section">
              <h3><ClipboardList size={17} aria-hidden="true" />BHC Medical History</h3>
              <p className="bhc-patient-detail-history">{referral.medicalHistory || 'Not recorded'}</p>
            </section>
            <VitalSignHistory referral={referral} />
          </>}
        </div>
      </div>

      <div role="tabpanel" id={`${id}-medicines-panel`} aria-labelledby={`${id}-medicines-tab`} hidden={activeTab !== 'medicines'}>
        <section className="bhc-patient-detail-section">
          <h3><Pill size={17} aria-hidden="true" />Medicines Received</h3>
          {distributions.length ? <div className="bhc-patient-detail-medicines">{distributions.map((item) => (
            <article key={item.id} className="bhc-patient-detail-medicine">
              <div><h4>{item.medicineName}</h4>{item.dosage && <p>{item.dosage}</p>}</div>
              <DetailFields fields={[
                ['Quantity Issued', item.quantity], ['Date Received', item.distributedAt],
                ...(item.distributedBy ? [['Issued By', item.distributedBy]] : []),
                ...(item.instructions ? [['Instructions', item.instructions]] : []),
              ]} />
            </article>
          ))}</div> : <EmptyDetails icon={<Package size={24} aria-hidden="true" />} title="No medicines received yet">Medicine distributions will appear here once recorded.</EmptyDetails>}
        </section>
      </div>
    </div>

    <footer className="mc-modal-actions">
      <button type="button" onClick={onClose}>Close</button>
      <button type="button" className="mc-modal-primary" onClick={onEdit}><Pencil size={16} />Edit Details</button>
    </footer>
  </dialog>
}
