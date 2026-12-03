import { useSuccessToast } from '../shared/appToast'
import { AlertTriangle, Eye, FileText, Loader2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import ClinicalDocumentDialog from '../shared/ClinicalDocumentDialog'
import StatusBadge from '../shared/StatusBadge'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { fetchConsultation, requestConsultationCertificate } from '../../../services/consultations'
import { patientReferralStatus } from '../../../services/patientReferrals'
import usePatientReferrals from './usePatientReferrals'

const statusLabels = {
  completed: 'Completed',
  cancelled: 'Cancelled',
  declined: 'Declined',
}
const emptyFilters = { search: '', date: '', status: '' }
const columns = ['Referral / Date', 'Destination', 'Status', 'Actions']
const displayDate = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const filterDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })

const getHistoryStatus = patientReferralStatus

function ReferralDate({ date }) {
  const timestamp = Date.parse(date)
  if (!Number.isFinite(timestamp)) return 'Date not recorded'
  return <time dateTime={date}>{displayDate.format(timestamp)}</time>
}

function PastReferralDetails({ referral, onClose }) {
  const showSuccessToast = useSuccessToast()
  const dialogRef = useRef(null)
  const titleId = useId()
  const certificateFormId = useId()
  const purposeInput = useRef(null)
  const requestButton = useRef(null)
  const pendingNotice = useRef(null)
  const historyStatus = getHistoryStatus(referral.status)
  const status = statusLabels[historyStatus]
  const consultationId = historyStatus === 'completed' ? referral.consultationDetails?.[0]?.id : null
  const [consultation, setConsultation] = useState(null)
  const [certificateError, setCertificateError] = useState('')
  const [requestOpen, setRequestOpen] = useState(false)
  const [purpose, setPurpose] = useState('')
  const [sending, setSending] = useState(false)
  const [showCertificate, setShowCertificate] = useState(false)
  const hasCertificate = Boolean(consultation?.certificateIssuedAt && consultation.certificatePurpose)
  const requestedPurpose = consultation?.certificateRequestPurpose

  useEffect(() => {
    const dialog = dialogRef.current
    const trigger = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (trigger?.isConnected) trigger.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    if (!consultationId) return
    let active = true
    fetchConsultation(consultationId)
      .then((record) => { if (active) setConsultation(record) })
      .catch(() => { if (active) setCertificateError('Unable to load the certificate status. Reopen these details to try again.') })
    return () => { active = false }
  }, [consultationId])

  useEffect(() => {
    if (requestOpen) purposeInput.current?.focus()
    else (requestButton.current || pendingNotice.current)?.focus()
  }, [requestOpen])

  const submitCertificateRequest = async (event) => {
    event.preventDefault()
    if (sending || !purpose.trim()) return
    setSending(true)
    setCertificateError('')
    try {
      const record = await requestConsultationCertificate(consultationId, purpose.trim())
      setConsultation(record)
      showSuccessToast('Medical certificate request sent to your doctor.')
      setRequestOpen(false)
      setPurpose('')
    } catch (error) {
      setCertificateError(getApiErrorMessage(error, 'Unable to send your certificate request. Please try again.'))
    } finally {
      setSending(false)
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="mc-modal mc-modal-workflow patient-past-referral-dialog"
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return
        event.preventDefault()
        if (!sending) onClose()
      }}
    >
      <header className="mc-modal-header">
        <div>
          <h2 id={titleId}>Referral Details</h2>
          <p>{referral.code}</p>
        </div>
        <button className="mc-modal-close" type="button" aria-label="Close referral details" disabled={sending} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="mc-modal-scroll patient-past-referral-details">
        <section className="mc-modal-panel">
          <h3>Referral information</h3>
          <dl>
            <div><dt>Submitted from</dt><dd>{referral.referredFrom}</dd></div>
            <div><dt>Destination</dt><dd>{referral.referredTo}</dd></div>
            <div><dt>Referred by</dt><dd>{referral.referredBy}</dd></div>
            <div><dt>Specialty</dt><dd>{referral.recordedSpecialty || 'Not recorded'}</dd></div>
            {referral.callTakenBy && <div><dt>Call taken by</dt><dd>{referral.callTakenBy}</dd></div>}
            <div className="patient-past-referral-full"><dt>Reason</dt><dd>{referral.chiefComplaint}</dd></div>
            <div className="patient-past-referral-full">
              <dt>Clinical notes</dt>
              <dd>{referral.otherDiagnosis || 'No additional notes recorded.'}</dd>
            </div>
          </dl>
        </section>

        <section className="mc-modal-panel">
          <h3>Referral timeline</h3>
          <ol className="patient-past-referral-timeline">
            <li><strong>Referred</strong><ReferralDate date={referral.date} /></li>
            <li><span>Final status</span><StatusBadge status={referral.status}>{status}</StatusBadge></li>
          </ol>
        </section>
        {consultationId && (
          <section className="mc-modal-panel patient-certificate-panel" aria-label="Medical certificate">
            <h3>Medical Certificate</h3>
            {hasCertificate ? (
              <div className="patient-certificate-status">
                <StatusBadge status="completed">Prepared</StatusBadge>
                <span>Contact the facility to have your certificate signed.</span>
              </div>
            ) : requestedPurpose ? (
              <div ref={pendingNotice} className="patient-certificate-status" role="status" tabIndex={-1}>
                <StatusBadge status="pending">Pending Doctor Review</StatusBadge>
                <span>Requested for {requestedPurpose}</span>
              </div>
            ) : requestOpen ? (
              <form id={certificateFormId} className="patient-certificate-request" onSubmit={submitCertificateRequest}>
                <label>
                  <span>Purpose</span>
                  <input ref={purposeInput} value={purpose} maxLength={255} required disabled={sending}
                    placeholder="e.g. School or employment" onChange={(event) => setPurpose(event.target.value)} />
                </label>
                <button className="mc-modal-button mc-modal-secondary" type="button" disabled={sending} onClick={() => {
                  setRequestOpen(false)
                  setCertificateError('')
                }}>Cancel Request</button>
              </form>
            ) : consultation ? (
              <p>{consultation.diagnosis?.trim() ? 'Send a certificate request to the doctor who saw you.' : 'Contact your facility to request a certificate for this visit.'}</p>
            ) : !certificateError && <p role="status">Loading certificate status...</p>}
            {certificateError && <p className="patient-certificate-error" role="alert">{certificateError}</p>}
          </section>
        )}
      </div>

      <footer className="mc-modal-actions">
        <button className="mc-modal-secondary" type="button" disabled={sending} onClick={onClose}>Close</button>
        {hasCertificate ? (
          <button className="mc-modal-primary" type="button" onClick={() => setShowCertificate(true)}>
            <FileText size={16} aria-hidden="true" />View Certificate
          </button>
        ) : requestOpen ? (
          <button className="mc-modal-primary" type="submit" form={certificateFormId} disabled={sending || !purpose.trim()}>
            {sending ? 'Sending...' : 'Send Request'}
          </button>
        ) : !requestedPurpose && consultation?.diagnosis?.trim() && (
          <button ref={requestButton} className="mc-modal-primary" type="button" onClick={() => setRequestOpen(true)}>
            <FileText size={16} aria-hidden="true" />Request Medical Certificate
          </button>
        )}
      </footer>
      {showCertificate && <ClinicalDocumentDialog referral={referral} consultation={consultation} onClose={() => setShowCertificate(false)} />}
    </dialog>
  )
}

function PatientPastReferrals({ referralId } = {}) {
  const { referrals, isLoading, errorMessage, retry } = usePatientReferrals()
  const [selectedReferralId, setSelectedReferralId] = useState(referralId)
  const selectedReferral = referrals.find((referral) => String(referral.id) === String(selectedReferralId))
  const [filters, setFilters] = useState(emptyFilters)

  const historyReferrals = useMemo(
    () => referrals
      .filter((referral) => Object.hasOwn(statusLabels, getHistoryStatus(referral.status)))
      .sort((first, second) => (Date.parse(second.date) || 0) - (Date.parse(first.date) || 0)),
    [referrals],
  )

  const searchText = filters.search.trim().toLowerCase()
  const filteredReferrals = historyReferrals.filter((referral) => {
    if (filters.status && getHistoryStatus(referral.status) !== filters.status) return false
    if (filters.date) {
      const timestamp = Date.parse(referral.date)
      if (!Number.isFinite(timestamp) || filterDate.format(timestamp) !== filters.date) return false
    }
    return [referral.code, referral.referredTo, referral.referredFrom, referral.chiefComplaint, referral.recordedSpecialty]
      .some((value) => String(value ?? '').toLowerCase().includes(searchText))
  })

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  return (
    <>
      <div className="patient-page-heading">
        <div>
          <span>Referral</span>
          <h1>Past Referrals</h1>
          <p>View your completed, cancelled, and declined referrals.</p>
        </div>
      </div>
      {errorMessage && <div className="patient-dashboard-alert" role="alert"><AlertTriangle size={16} /><span>{errorMessage}</span><button type="button" onClick={retry}>Try Again</button></div>}

      <section className="patient-past-referrals-page" aria-label="Referral history">
        <BHCFilterToolbar
          placeholder="Search referrals..."
          searchLabel="Search by referral code, facility, specialty, or reason"
          value={filters.search}
          onSearch={(value) => updateFilter('search', value)}
          active={Boolean(filters.date || filters.status)}
        >
          <label>
            Status
            <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
              <option value="">All statuses</option>
              {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          <label>
            Submitted date
            <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
          </label>
          <button type="button" onClick={() => setFilters(emptyFilters)}>Clear Filters</button>
        </BHCFilterToolbar>

        {isLoading ? (
          <div className="patient-past-referrals-empty" role="status">
            <Loader2 className="cho-map-spin" size={17} aria-hidden="true" />Loading referral history...
          </div>
        ) : errorMessage && !referrals.length ? null : filteredReferrals.length === 0 ? (
          <div className="patient-past-referrals-empty" role="status">
            {historyReferrals.length ? 'No referrals match your search and filters.' : 'You have no past referrals yet.'}
          </div>
        ) : (
          <div className="patient-past-referrals-table" role="table" aria-label="Past referrals">
            <BHCListHeader columns={columns} />
            {filteredReferrals.map((referral) => (
              <div className="patient-past-referral-row" key={referral.id} role="row">
                <div className="patient-past-referral-code" role="cell">
                  <span className="patient-past-referral-file-icon"><FileText size={18} aria-hidden="true" /></span>
                  <div><strong>{referral.code}</strong><ReferralDate date={referral.date} /></div>
                </div>
                <div role="cell">
                  <span className="patient-past-referral-label" aria-hidden="true">Destination</span>
                  <strong>{referral.referredTo}</strong>
                  {referral.recordedSpecialty && <small>{referral.recordedSpecialty}</small>}
                </div>
                <div role="cell">
                  <span className="patient-past-referral-label" aria-hidden="true">Status</span>
                  <StatusBadge status={referral.status}>{statusLabels[getHistoryStatus(referral.status)]}</StatusBadge>
                </div>
                <div className="patient-past-referral-actions" role="cell">
                  <button type="button" aria-label={`View details for ${referral.code}`} onClick={() => setSelectedReferralId(referral.id)}>
                    <Eye size={15} aria-hidden="true" />View Details
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {selectedReferral && Object.hasOwn(statusLabels, getHistoryStatus(selectedReferral.status)) && <PastReferralDetails key={selectedReferral.id} referral={selectedReferral} onClose={() => setSelectedReferralId(null)} />}
    </>
  )
}

export default PatientPastReferrals
