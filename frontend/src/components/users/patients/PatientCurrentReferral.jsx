import StatusBadge from '../shared/StatusBadge'
import { useMemo, useState } from 'react'
import { AlertTriangle, CalendarDays, Check, Clock, FileText, HeartPulse, Info, Loader2, MapPin, Printer } from 'lucide-react'
import { BHCMedicalReferralStub, MedicalReferralStubPreview } from '../bhc/BHCReferralStub'
import { isPastPatientReferral, patientReferralSteps, patientReferralStep, patientReferralStage } from '../../../services/patientReferrals'
import usePatientReferrals from './usePatientReferrals'

const formatStatus = (status) =>
  status ? status.charAt(0).toUpperCase() + status.slice(1).replace('-', ' ') : 'Pending'

const formatReferralDate = (value) => {
  if (!value) return 'Not recorded'
  const parsedDate = new Date(value)
  return Number.isNaN(parsedDate.getTime())
    ? 'Not recorded'
    : new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'numeric', day: 'numeric', year: 'numeric' }).format(parsedDate)
}

function PatientCurrentReferral({ onOpenPastReferrals, referralId }) {
  const { referrals, isLoading, errorMessage, retry } = usePatientReferrals()
  const [selectedId, setSelectedId] = useState(referralId)
  const [showStub, setShowStub] = useState(false)
  const activeReferrals = useMemo(
    () => referrals.filter((referral) => !isPastPatientReferral(referral)),
    [referrals],
  )
  const activeReferral = activeReferrals.find((referral) => String(referral.id) === String(selectedId)) || activeReferrals[0] || null
  const currentStep = patientReferralStep(activeReferral)
  const currentStage = patientReferralStage(activeReferral)
  const latestReferral = referrals[0]

  return (
    <>
      <div className="patient-page-heading">
        <div>
          <span>Referral</span>
          <h1>Current Referral</h1>
          <p>View the status of your active referral submitted from the BHC.</p>
        </div>
      </div>

      {errorMessage && <div className="patient-dashboard-alert" role="alert"><AlertTriangle size={16} /><span>{errorMessage}</span><button type="button" onClick={retry}>Try Again</button></div>}
      {activeReferrals.length > 1 && <label className="patient-current-referral-selection">Active referral
        <select value={activeReferral.id} onChange={(event) => { setSelectedId(event.target.value); setShowStub(false) }}>
          {activeReferrals.map((referral) => <option key={referral.id} value={referral.id}>{referral.code} · {referral.referredTo}</option>)}
        </select>
      </label>}

      {isLoading ? (
        <article className="patient-referral-card">
          <div className="patient-referral-note">
            <Loader2 className="cho-map-spin" size={16} />
            <p>Loading your referral status...</p>
          </div>
        </article>
      ) : errorMessage && !referrals.length ? null : !activeReferral ? (
        <article className="patient-referral-card">
          <header>
            <div>
              <span>Current Referral</span>
              <h2>No active referral</h2>
              <p>{latestReferral
                ? `Your latest referral, ${latestReferral.code}, is ${formatStatus(latestReferral.status).toLowerCase()}. You can view its record in Past Referrals.`
                : 'Your active referral will appear here once a BHC submits it.'}</p>
            </div>
            {latestReferral
              ? <StatusBadge status={latestReferral.status}>{formatStatus(latestReferral.status)}</StatusBadge>
              : <strong>Clear</strong>}
          </header>
          {latestReferral && onOpenPastReferrals && <button className="patient-referral-history-button" type="button" onClick={onOpenPastReferrals}>
            <FileText size={16} aria-hidden="true" />View Past Referrals
          </button>}
        </article>
      ) : (
      <article className="patient-current-referral-card">
        <header className="patient-current-referral-hero">
          <div>
            <span>Current Referral</span>
            <h2>{activeReferral.referredTo}</h2>
            <p>Submitted from {activeReferral.referredFrom}</p>
          </div>
          <div className="patient-current-referral-status">
            <Clock size={20} aria-hidden="true" />
            <span>{currentStage}</span>
          </div>
        </header>

        <div className="patient-current-referral-details">
          <div className="patient-current-referral-detail">
            <span className="patient-current-referral-detail-icon"><FileText size={27} aria-hidden="true" /></span>
            <span className="patient-current-referral-detail-copy"><small>Referral Code</small><strong>{activeReferral.code}</strong></span>
          </div>
          <div className="patient-current-referral-detail">
            <span className="patient-current-referral-detail-icon"><CalendarDays size={27} aria-hidden="true" /></span>
            <span className="patient-current-referral-detail-copy"><small>Date Submitted</small><strong>{formatReferralDate(activeReferral.date)}</strong></span>
          </div>
          <div className="patient-current-referral-detail">
            <span className="patient-current-referral-detail-icon"><HeartPulse size={29} aria-hidden="true" /></span>
            <span className="patient-current-referral-detail-copy"><small>Reason</small><strong>{activeReferral.chiefComplaint}</strong></span>
          </div>
          <div className="patient-current-referral-detail">
            <span className="patient-current-referral-detail-icon"><MapPin size={28} aria-hidden="true" /></span>
            <span className="patient-current-referral-detail-copy"><small>Referred By</small><strong>{activeReferral.referredBy}</strong></span>
          </div>
        </div>

        <div className="patient-referral-timeline-scroll">
          <div className="patient-referral-timeline" aria-label="Referral status tracking">
            {patientReferralSteps.map((step, index) => {
              const stepState = index < currentStep ? 'is-complete' : index === currentStep ? 'is-current' : ''
              return (
                <div className={stepState} key={step} aria-current={index === currentStep ? 'step' : undefined}>
                  <span>{index < currentStep ? <Check size={22} strokeWidth={3} aria-hidden="true" /> : index + 1}</span>
                  <small>{step}</small>
                </div>
              )
            })}
          </div>
        </div>

        <div className="patient-current-referral-note">
          <Info size={24} aria-hidden="true" />
          <p>Your referral is currently {currentStage.toLowerCase()}.{activeReferral.assignedDoctorId ? ` Assigned doctor: ${activeReferral.assignedDoctor}.` : ' Please wait for the next update from the health office.'}</p>
        </div>
      </article>
      )}
      {activeReferral && <section className="patient-current-referral-stub" aria-label="Current referral stub">
        <div className="patient-current-stub-heading"><h2>Referral Stub</h2><button type="button" onClick={() => setShowStub(true)}><Printer size={16} aria-hidden="true" />View / Print Stub</button></div>
        <MedicalReferralStubPreview referral={activeReferral} />
      </section>}
      {showStub && activeReferral && <BHCMedicalReferralStub referral={activeReferral} onClose={() => setShowStub(false)} />}
    </>
  )
}

export default PatientCurrentReferral
