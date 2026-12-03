import StatusBadge from '../shared/StatusBadge'
import BHCFilterToolbar from './BHCFilterToolbar'
import BHCListHeader from './BHCListHeader'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, ChevronDown, Eye, Filter, House, Phone, Printer, QrCode, UserRound, Send, X, XCircle } from 'lucide-react'
import { updateReferral } from '../../../services/referrals'
import '../opd/OPDReferralSheet.css'

const steps = ['Referred', 'Seen', 'Assigned', 'Accepted', 'Arrived', 'Admitted', 'Completed']
const referralTabs = [['', 'All Referrals'], ['seen', 'Seen'], ['assigned', 'Assigned'], ['accepted', 'Accepted']]
const emptyFilters = { search: '', date: '', specialty: '', sex: '', status: '' }

const getReferralView = (referral) => {
  const localPatient = referral.patient && typeof referral.patient === 'object' ? referral.patient : null
  const status = referral.status?.toLowerCase() || 'pending'
  const isAwaitingDoctor = referral.assignedDoctorId && ['pending', 'seen'].includes(status)
  const specialty = referral.recordedSpecialty ?? referral.specialty

  return {
    id: referral.code || referral.id,
    backendId: referral.backendId || referral.id,
    patientName: localPatient?.name || referral.patient || 'Patient',
    gender: localPatient?.gender || referral.sex || 'Not set',
    contact: localPatient?.contactNumber || referral.contactNumber || 'No contact number',
    age: localPatient?.age ?? referral.age ?? 'Age not set',
    barangay: localPatient?.barangay || referral.barangay || 'No barangay',
    municipality: localPatient?.municipality || 'Lucena City',
    destination: referral.destination || referral.referredTo || 'Lucena City Health Office',
    status: isAwaitingDoctor ? 'assigned' : status,
    specialty: specialty?.trim() || 'General',
    referredBy: referral.referredBy || 'BHC Staff',
    chiefComplaint: referral.chiefComplaint || 'For assessment',
    date: referral.date || new Date().toISOString(),
    weight: referral.weight || 'Not set',
    temperature: referral.temperature || 'Not set',
    bp: referral.bp || 'Not set',
    o2sat: referral.o2sat || 'Not set',
    height: referral.height || 'Not set',
    respirationRate: referral.respirationRate || 'Not set',
    cardiacRate: referral.cardiacRate || 'Not set',
    ekonsultEncounter: referral.ekonsultEncounter || 'No',
    visitNumber: referral.visitNumber || 'Not indicated',
    profiledAtBhs: referral.profiledAtBhs || 'No',
  }
}

function BHCReferredPatients({ referrals, onReferralUpdated, onViewReferralStub }) {
  const [filters, setFilters] = useState(emptyFilters)
  const [selectedReferral, setSelectedReferral] = useState(null)
  const [actionError, setActionError] = useState('')
  const referralCards = useRef(null)

  useEffect(() => {
    if (referralCards.current) referralCards.current.scrollTop = 0
  }, [filters])

  const referralViews = useMemo(() => referrals.map(getReferralView), [referrals])
  const specialties = [...new Set(referralViews.map((referral) => referral.specialty))].sort()
  const statuses = [...new Set([
    ...referralTabs.slice(1).map(([status]) => status),
    ...referralViews.map((referral) => referral.status),
  ])]

  const { search, date, specialty, sex, status } = filters
  const matchingReferrals = useMemo(() => {
    const searchText = search.trim().toLowerCase()

    return referralViews.filter((referral) => {
      const matchesSearch =
        !searchText ||
        [referral.id, referral.patientName, referral.barangay, referral.destination, referral.specialty]
          .some((value) => String(value).toLowerCase().includes(searchText))
      const matchesDate = !date || referral.date?.slice(0, 10) === date

      return (
        matchesSearch &&
        matchesDate &&
        (!specialty || referral.specialty === specialty) &&
        (!sex || referral.gender === sex)
      )
    })
  }, [search, date, specialty, sex, referralViews])
  const filteredReferrals = status
    ? matchingReferrals.filter((referral) => referral.status === status)
    : matchingReferrals

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  const handleCancelReferral = async (referral) => {
    try {
      const updatedReferral = await updateReferral(referral.backendId, { status: 'cancelled' })
      onReferralUpdated?.(updatedReferral)
      setActionError('')
    } catch {
      setActionError('Unable to cancel referral in the backend.')
    }
  }

  const openReferralStub = (referral) => {
    const savedReferral = referrals.find((item) => (item.backendId || item.id) === referral.backendId)
    if (savedReferral) onViewReferralStub(savedReferral)
  }

  const handlePrintReferral = (referral) => {
    setSelectedReferral(referral)
    window.setTimeout(() => window.print(), 50)
  }

  return (
    <>
      <div className="bhc-page-heading track-chart-heading">
        <div>
          <span>Referral</span>
          <h1>Referred Patients</h1>
          <p>Track outgoing referrals and their transfer progress.</p>
        </div>
      </div>

      <div className="bhc-list-tabs" role="group" aria-label="Referral status shortcuts">
        {referralTabs.map(([key, label]) => (
          <button type="button" key={key} aria-pressed={status === key} onClick={() => updateFilter('status', key)}>
            {label}
            <span>{key ? matchingReferrals.filter((referral) => referral.status === key).length : matchingReferrals.length}</span>
          </button>
        ))}
      </div>

      <section className="bhc-referral-page bhc-outgoing-page">
        <BHCFilterToolbar placeholder="Code, Patient, Location" value={search} onSearch={(value) => updateFilter('search', value)}
          active={date || specialty || sex || status}>
          <label>
            <span>Date</span>
            <input type="date" value={date} onChange={(event) => updateFilter('date', event.target.value)} />
          </label>
          <label>
            <span>Specialty</span>
            <select value={specialty} onChange={(event) => updateFilter('specialty', event.target.value)}>
              <option value="">All Specialties</option>
              {specialties.map((option) => (
                <option key={option}>{option}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Sex</span>
            <select value={sex} onChange={(event) => updateFilter('sex', event.target.value)}>
              <option value="">All Sexes</option>
              <option>Male</option>
              <option>Female</option>
            </select>
          </label>
          <label>
            <span>Status</span>
            <select value={status} onChange={(event) => updateFilter('status', event.target.value)}>
              <option value="">All Statuses</option>
              {statuses.map((option) => (
                <option key={option} value={option}>{option[0].toUpperCase() + option.slice(1)}</option>
              ))}
            </select>
          </label>
          <button className="filter-button" type="button" onClick={() => setFilters(emptyFilters)}>
            <Filter size={15} />
            Reset Filter
          </button>
        </BHCFilterToolbar>

        <div ref={referralCards} className="bhc-referred-list bhc-scroll-cards" role="region" aria-label="Referred patient cards" tabIndex={0}>
          {actionError && (
            <article className="bhc-referral-empty">
              <AlertTriangle size={18} />
              <div>
                <h2>Referral action failed</h2>
                <p>{actionError}</p>
              </div>
            </article>
          )}
          {filteredReferrals.length > 0 ? (
            <div className="bhc-card-table bhc-referral-results">
              <BHCListHeader columns={['Patient', 'Referral Code', 'Status', 'Actions']} decorative />
              {filteredReferrals.map((referralView) => {
                const completedStepIndex = Math.max(0, steps.findIndex((step) => step.toLowerCase() === referralView.status))

                return (
                  <article className="bhc-outgoing-row" key={referralView.id}>
                    <details className="bhc-referral-disclosure">
                      <summary aria-label={`Show referral information for ${referralView.patientName}, ${referralView.id}, ${referralView.status}`}>
                        <div className="track-chart-summary">
                          <div className="bhc-list-identity">
                            <div className="track-chart-avatar" aria-hidden="true"><UserRound size={30} /></div>
                            <div className="track-chart-identity">
                              <h2>{referralView.patientName}</h2>
                              <div className="track-chart-demographics">
                                <span><CalendarDays aria-hidden="true" />{typeof referralView.age === 'number' ? referralView.age + ' years old' : referralView.age}</span>
                                <span><UserRound aria-hidden="true" />{referralView.gender}</span>
                                <span><House aria-hidden="true" />{referralView.barangay}, {referralView.municipality}</span>
                                <span><Phone aria-hidden="true" />{referralView.contact}</span>
                              </div>
                            </div>
                          </div>
                          <strong className="bhc-list-reference">{referralView.id}</strong>
                          <div className="bhc-list-status">
                            <StatusBadge status={referralView.status} />
                          </div>
                          <div className="bhc-list-actions">
                            <span className="chart-action">
                              <Eye size={16} aria-hidden="true" />
                              Referral details
                              <ChevronDown className="bhc-referral-chevron" size={14} aria-hidden="true" />
                            </span>
                          </div>
                        </div>
                      </summary>

                      <div className="referral-destination">
                        <Send size={15} />
                        {referralView.patientName} was referred to {referralView.destination}
                      </div>

                      <div className="referral-steps" role="list" aria-label="Referral progress">
                        {steps.map((step, stepIndex) => (
                          <div className={stepIndex <= completedStepIndex ? 'complete' : ''} key={step} role="listitem" aria-current={stepIndex === completedStepIndex ? 'step' : undefined}>
                            <span>{stepIndex + 1}</span>
                            <small>{step}</small>
                          </div>
                        ))}
                      </div>

                      <div className="referral-log">
                        <time>{new Date(referralView.date).toLocaleString()}</time>
                        <p>
                          <strong>{referralView.specialty}</strong> referral submitted by {referralView.referredBy}.
                        </p>
                        <p>Complaint: {referralView.chiefComplaint}</p>
                        <p>
                          Vitals: Weight {referralView.weight}, Temp {referralView.temperature}, BP {referralView.bp},
                          O2 {referralView.o2sat}, Height {referralView.height}, RR {referralView.respirationRate},
                          CR {referralView.cardiacRate}
                        </p>
                        <p>
                          eKonsult first encounter: {referralView.ekonsultEncounter}; Visit No: {referralView.visitNumber};
                          Profiled at BHS: {referralView.profiledAtBhs}
                        </p>
                      </div>

                      <div className="referral-card-actions">
                        <button className="view-patient-button" type="button" onClick={() => setSelectedReferral(referralView)}>
                          <Eye size={14} />
                          View Patient
                        </button>
                        <button
                          className="secondary-action-button"
                          type="button"
                          disabled={referralView.status === 'cancelled'}
                          onClick={() => handleCancelReferral(referralView)}
                        >
                          <XCircle size={14} />
                          Cancel
                        </button>
                        <button className="warning-action-button" type="button" onClick={() => handlePrintReferral(referralView)}>
                          <Printer size={14} />
                          Print
                        </button>
                        <button className="view-patient-button" type="button" onClick={() => openReferralStub(referralView)}>
                          <QrCode size={14} aria-hidden="true" />
                          View Referral Stub
                        </button>
                      </div>
                    </details>
                  </article>
                )
              })}
            </div>
          ) : (
            <article className="bhc-referral-empty">
              <AlertTriangle size={18} />
              <div>
                <h2>{referralViews.length ? 'No matching referrals' : 'No referred patients yet'}</h2>
                <p>{referralViews.length ? 'Choose a different status or change your filters.' : 'Submit a referral from the patient list to show it here.'}</p>
              </div>
            </article>
          )}
        </div>
      </section>

      {selectedReferral && (
        <div className="patient-modal-backdrop" role="presentation">
          <section aria-modal="true" role="dialog" className="mc-modal patient-modal referral-modal bhc-referral-view-sheet" aria-label="Referral details">
            <header className="mc-modal-header">
              <div><span className="bhc-request-sheet-eyebrow">Barangay Health Center · Lucena City</span><h2>Medical Referral Record</h2></div>
              <button className="mc-modal-close" type="button" aria-label="Close referral details" onClick={() => setSelectedReferral(null)}>
                <X size={18} />
              </button>
            </header>
            <div className="mc-modal-body opd-medical-sheet">
              <div className="opd-sheet-identification"><div><span>Referral Reference</span><strong>{selectedReferral.id}</strong></div><div><span>Recorded Date</span><strong>{selectedReferral.date ? new Date(selectedReferral.date).toLocaleString('en-PH') : 'Not recorded'}</strong></div><div><span>Status</span><StatusBadge status={selectedReferral.status} /></div></div>
              <section className="opd-sheet-section"><h3>01 · Patient Particulars</h3><dl className="opd-sheet-fields">{[['Patient Name', selectedReferral.patientName], ['Age / Sex', `${selectedReferral.age} / ${selectedReferral.gender}`], ['Barangay', selectedReferral.barangay], ['Municipality', selectedReferral.municipality]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}</dl></section>
              <section className="opd-sheet-section"><h3>02 · Referral Information</h3><dl className="opd-sheet-fields"><div><dt>Receiving Facility</dt><dd>{selectedReferral.destination}</dd></div><div><dt>Specialty</dt><dd>{selectedReferral.specialty}</dd></div><div className="opd-sheet-wide"><dt>Chief Complaint / Reason</dt><dd>{selectedReferral.chiefComplaint}</dd></div></dl></section>
              <section className="opd-sheet-section"><h3>03 · Recorded Vital Signs</h3><dl className="opd-sheet-vitals">{[['Weight', selectedReferral.weight], ['Temperature', selectedReferral.temperature], ['Blood Pressure', selectedReferral.bp], ['Oxygen Saturation', selectedReferral.o2sat], ['Height', selectedReferral.height], ['Respiratory Rate', selectedReferral.respirationRate], ['Cardiac Rate', selectedReferral.cardiacRate]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}</dl></section>
              <section className="opd-sheet-section"><h3>04 · eKonsult / BHS Profile</h3><dl className="opd-sheet-vitals"><div><dt>First eKonsult Encounter</dt><dd>{selectedReferral.ekonsultEncounter}</dd></div><div><dt>Visit Number</dt><dd>{selectedReferral.visitNumber}</dd></div><div><dt>Profiled at BHS</dt><dd>{selectedReferral.profiledAtBhs}</dd></div></dl></section>
              <section className="opd-sheet-section"><h3>05 · Referring Personnel</h3><dl className="opd-sheet-fields"><div className="opd-sheet-wide"><dt>Referred By</dt><dd>{selectedReferral.referredBy}</dd></div></dl></section>
            </div>
            <div className="mc-modal-actions patient-form-actions">
              <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => openReferralStub(selectedReferral)}><QrCode size={15} aria-hidden="true" />View Referral Stub</button>
              <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setSelectedReferral(null)}><X size={15} />Close</button>
            </div>
          </section>
        </div>
      )}
    </>
  )
}

export default BHCReferredPatients
