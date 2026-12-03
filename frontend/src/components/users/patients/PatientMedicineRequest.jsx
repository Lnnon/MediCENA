import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import { PrescriptionFilePreview } from '../bhc/BHCPrescriptionReview'
import { ChevronDown, Eye, FileText, History, Inbox, Loader2, Plus, QrCode } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  fetchPatientMedicineRequests,
  fetchPatientMedicineDistributions,
  groupPatientMedicineRequests,
  medicineFormulationLabel,
  medicineReferralBatchCode,
  patientMedicineRequestCode,
} from '../../../services/medicines'
import MedicineRequestProgress, { PrescriptionRequestSteps } from '../shared/MedicineRequestProgress'
import { PatientMedicineReferralStub, PatientMedicineRequestStub } from '../bhc/BHCReferralStub'
import pollWhileVisible from '../shared/pollWhileVisible'
import PatientMedicineRequestComposer, { PatientMedicineDialog } from './PatientMedicineRequestComposer'

const displayDate = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'Asia/Manila' })
const formatDate = (value) => {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? displayDate.format(date) : 'Date unavailable'
}

const requestColumns = ['Request / Date', 'Medicines', 'Status', 'Actions']
const medicineCount = (count) => count + (count === 1 ? ' medicine' : ' medicines')

function requestStatusNote(group) {
  const breakdown = new Map()
  for (const item of group.items) breakdown.set(item.status, (breakdown.get(item.status) || 0) + 1)
  if (breakdown.size > 1) return [...breakdown].map(([status, count]) => count + ' ' + status).join(' · ')
  return group.items.every((item) => item.pharmacyRequest) ? 'CHO Pharmacy' : group.items[0].facility
}

function MedicineRequestProgressDetails({ request, onViewReferralStub, showDosage = false }) {
  const dispensed = request.pharmacyRequest?.dispensedMedicine
  const releasedAtBhc = request.rawStatus === 'received' && request.acceptedBhcMedicine
  return (
    <>
      {showDosage && (request.type || request.dosage) && <p className="patient-request-dosage">
        {request.type && <>Type: <strong>{request.type}</strong> · </>}
        {request.dosage && <>Dosage: <strong>{request.dosage}</strong> · </>}
        Quantity: <strong>{request.quantity}</strong>
      </p>}
      <PrescriptionRequestSteps request={request} />
      {releasedAtBhc && <p className="patient-request-dosage">Released at BHC · <strong>{medicineFormulationLabel(releasedAtBhc)}</strong> · {request.acceptedBhcQuantity} unit(s)</p>}
      {request.pharmacyRequest && (
        <div className="patient-request-pharmacy-progress">
          <strong>CHO Pharmacy Progress</strong>
          <MedicineRequestProgress request={request.pharmacyRequest} />
          {request.pharmacyRequest.reviewedMedicine?.name && (
            <p className="patient-request-dosage">Reviewed by BHC · <strong>{medicineFormulationLabel(request.pharmacyRequest.reviewedMedicine)}</strong> · {request.pharmacyRequest.quantity} unit(s)</p>
          )}
          {dispensed && <p className="patient-request-dosage">Dispensed at CHO Pharmacy · <strong>{medicineFormulationLabel(dispensed)}</strong> · {request.pharmacyRequest.quantity} unit(s)</p>}
          {request.pharmacyRequest.referralBatchId ? (
            <p className="patient-request-dosage">CHO Referral {medicineReferralBatchCode(request.pharmacyRequest.referralBatchId)}</p>
          ) : (
            <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onViewReferralStub(request.backendId)}>
              <QrCode size={15} aria-hidden="true" /> View Referral Stub
            </button>
          )}
        </div>
      )}
    </>
  )
}

function RequestStatusCard({ group, onViewRequestStub, onViewReferralStub, onViewPrescription }) {
  const first = group.items[0]
  const prescription = group.items.find((item) => item.prescriptionUrl)
  const referralBatches = new Map()
  for (const item of group.items) {
    const batchId = item.pharmacyRequest?.referralBatchId
    if (batchId && !referralBatches.has(batchId)) referralBatches.set(batchId, item.backendId)
  }
  return (
    <div className="patient-request-detail">
      <dl className="patient-request-meta">
        <div><dt>Request Reference</dt><dd>{group.id}</dd></div>
        <div><dt>Date Requested</dt><dd>{formatDate(group.createdAt)}</dd></div>
        <div><dt>Status</dt><dd><StatusBadge status={group.status} /></dd></div>
      </dl>
      <h3>Medicines in this request</h3>
      {group.items.length > 1 ? (
        <div className="patient-request-medicines">
          {group.items.map((item, index) => (
            <details key={item.backendId} open={index === 0}>
              <summary>
                <span><strong>{item.medicineName}</strong><small>{[item.type, item.dosage, `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</small></span>
                <StatusBadge status={item.rawStatus}>{item.status}</StatusBadge>
                <ChevronDown size={16} aria-hidden="true" />
              </summary>
              <div className="patient-request-medicine-progress"><MedicineRequestProgressDetails request={item} onViewReferralStub={onViewReferralStub} /></div>
            </details>
          ))}
        </div>
      ) : <div className="patient-request-single-medicine">
        <strong>{first.medicineName}</strong>
        <MedicineRequestProgressDetails request={first} onViewReferralStub={onViewReferralStub} showDosage />
      </div>}
      <div className="patient-request-card-actions">
        <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onViewRequestStub(group.id)}>
          <QrCode size={15} aria-hidden="true" /> View Request Stub
        </button>
        {[...referralBatches].map(([batchId, itemId]) => (
          <button key={batchId} className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onViewReferralStub(itemId)}>
            <QrCode size={15} aria-hidden="true" /> CHO Referral Stub · {medicineReferralBatchCode(batchId)}
          </button>
        ))}
        {prescription && (
          <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onViewPrescription(prescription.backendId)}>
            <FileText size={15} aria-hidden="true" /> View Prescription
          </button>
        )}
      </div>
    </div>
  )
}

function PatientMedicineRequest({ initialHistoryTab } = {}) {
  const showSuccessToast = useSuccessToast()
  const [requests, setRequests] = useState([])
  const [receivedMedicines, setReceivedMedicines] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [distributionError, setDistributionError] = useState('')
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [composerOpen, setComposerOpen] = useState(false)
  const [historyOpen, setHistoryOpen] = useState(Boolean(initialHistoryTab))
  const [historyTab, setHistoryTab] = useState(initialHistoryTab || 'requests')
  const [detailCode, setDetailCode] = useState(null)
  const [referralStubId, setReferralStubId] = useState(null)
  const [requestStubCode, setRequestStubCode] = useState(null)
  const [prescriptionId, setPrescriptionId] = useState(null)
  const [selectedPastRequestId, setSelectedPastRequestId] = useState(null)
  const requestRevision = useRef(0)

  const requestGroups = useMemo(() => groupPatientMedicineRequests(requests), [requests])
  const activeRequests = requestGroups.filter((group) => !group.finished)
  const pastRequests = requestGroups.filter((group) => group.finished)
  const selectedPastRequest = pastRequests.find((group) => group.id === selectedPastRequestId) || pastRequests[0]
  const selectedRequest = requestGroups.find((group) => group.id === detailCode)
  const requestStub = requestGroups.find((group) => group.id === requestStubCode)
  const referralStub = requests.find((request) => request.backendId === referralStubId && request.pharmacyRequest)
  const statuses = [...new Set(activeRequests.map((group) => group.status).concat(statusFilter || []))].sort()
  const searchTerms = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const filteredRequests = activeRequests.filter((group) => {
    if (statusFilter && group.status !== statusFilter) return false
    if (!searchTerms.length) return true
    const searchable = [group.id, formatDate(group.createdAt), ...group.items.flatMap((item) =>
      [item.id, item.medicineName, item.type, item.dosage])].join(' ').toLowerCase()
    return searchTerms.every((term) => searchable.includes(term))
  })

  useEffect(() => {
    let active = true
    const stop = pollWhileVisible(async () => {
      const revision = requestRevision.current
      const [requestResult, distributionResult] = await Promise.allSettled([
        fetchPatientMedicineRequests(), fetchPatientMedicineDistributions(),
      ])
      if (!active) return
      if (revision === requestRevision.current) {
        if (requestResult.status === 'fulfilled') setRequests(requestResult.value)
        setLoadError(requestResult.status === 'rejected' ? 'Unable to load your medicine requests.' : '')
        setIsLoading(false)
      }
      if (distributionResult.status === 'fulfilled') setReceivedMedicines(distributionResult.value)
      setDistributionError(distributionResult.status === 'rejected' ? 'Unable to load your received medicines.' : '')
    }, 7000)
    return () => { active = false; stop() }
  }, [])

  const handleSubmitted = (created) => {
    // An earlier poll can finish after the request was created.
    requestRevision.current += 1
    const createdIds = new Set(created.map((request) => request.backendId))
    setRequests((current) => [...created, ...current.filter((request) => !createdIds.has(request.backendId))])
    setComposerOpen(false)
    setQuery('')
    setStatusFilter('')
    setLoadError('')
    setIsLoading(false)
    showSuccessToast('Request ' + patientMedicineRequestCode(created[0]) + ' sent to your BHC with ' + medicineCount(created.length) + '.')
  }

  const requestActions = {
    onViewRequestStub: setRequestStubCode,
    onViewReferralStub: setReferralStubId,
    onViewPrescription: setPrescriptionId,
  }

  return <section className="patient-medicine-request-page">
    <header className="patient-page-heading patient-medicine-heading">
      <div><span>Medicine</span><h1>Request Medicine</h1><p>Track requests and send your prescription to your BHC.</p></div>
      <div className="patient-medicine-heading-actions">
        <button className="patient-medicine-button" type="button" aria-haspopup="dialog"
          onClick={() => { setHistoryTab('requests'); setHistoryOpen(true) }}>
          <History size={16} aria-hidden="true" />View History
        </button>
        <button className="patient-medicine-button patient-medicine-primary" type="button" aria-haspopup="dialog"
          onClick={() => setComposerOpen(true)}>
          <Plus size={17} aria-hidden="true" />New Request
        </button>
      </div>
    </header>

    {loadError && <p className="patient-request-message error" role="alert">{loadError}</p>}

    <BHCFilterToolbar placeholder="Search requests..." searchLabel="Search by request code or medicine" value={query}
      onSearch={setQuery} active={Boolean(statusFilter)}>
      <label>Request status<select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
        <option value="">All statuses</option>
        {statuses.map((status) => <option key={status}>{status}</option>)}
      </select></label>
      <button type="button" onClick={() => { setQuery(''); setStatusFilter('') }}>Clear Filters</button>
    </BHCFilterToolbar>

    {!isLoading && (!loadError || activeRequests.length > 0) && <p className="patient-medicine-list-count" role="status">
      {filteredRequests.length === activeRequests.length
        ? filteredRequests.length + (filteredRequests.length === 1 ? ' current request' : ' current requests')
        : 'Showing ' + filteredRequests.length + ' of ' + activeRequests.length + ' current requests'}
    </p>}
    <div className="patient-medicine-request-table" role="table" aria-label="Current medicine requests" aria-busy={isLoading}>
      <BHCListHeader columns={requestColumns} />
      {filteredRequests.map((group) => {
        const [first, ...rest] = group.items
        return <article key={group.id} className="patient-medicine-request-row" role="row">
          <div role="cell">
            <span className="patient-request-column-label">Request / Date</span>
            <strong>{group.id}</strong><time>{formatDate(group.createdAt)}</time>
          </div>
          <div role="cell">
            <span className="patient-request-column-label">Medicines</span>
            <strong>{first.medicineName}{rest.length > 0 && (' + ' + rest.length + ' more')}</strong>
            <small>{rest.length ? medicineCount(group.items.length) : [first.type, first.dosage, 'Qty ' + first.quantity].filter(Boolean).join(' · ')}</small>
          </div>
          <div role="cell">
            <span className="patient-request-column-label">Status</span>
            <StatusBadge status={group.status} /><small>{requestStatusNote(group)}</small>
          </div>
          <div role="cell" className="patient-medicine-row-actions">
            <button className="patient-medicine-button" type="button" aria-haspopup="dialog"
              aria-label={'View details for ' + group.id} onClick={() => setDetailCode(group.id)}>
              <Eye size={15} aria-hidden="true" />View
            </button>
          </div>
        </article>
      })}
    </div>
    {isLoading ? <p className="patient-medicine-empty" role="status"><Loader2 className="cho-map-spin" size={19} aria-hidden="true" />Loading requests…</p>
      : !loadError && filteredRequests.length === 0 && <p className="patient-medicine-empty" role="status">
        <Inbox size={23} aria-hidden="true" />
        {activeRequests.length ? 'No requests match your search or filter.' : 'You have no current medicine requests.'}
      </p>}

    {composerOpen && <PatientMedicineRequestComposer onClose={() => setComposerOpen(false)} onSubmitted={handleSubmitted} />}

    {detailCode && <PatientMedicineDialog title="Request Details" className="patient-medicine-details-dialog" onClose={() => setDetailCode(null)}>
      {selectedRequest ? <RequestStatusCard key={selectedRequest.id} group={selectedRequest} {...requestActions} />
        : <p className="patient-medicine-empty">This request is no longer available.</p>}
    </PatientMedicineDialog>}

    {historyOpen && <PatientMedicineDialog title="Medicine History" className="patient-medicine-details-dialog" onClose={() => setHistoryOpen(false)}>
      <div className="bhc-list-tabs patient-medicine-history-tabs" role="group" aria-label="Medicine history">
        <button type="button" aria-pressed={historyTab === 'requests'} onClick={() => setHistoryTab('requests')}>Past Requests</button>
        <button type="button" aria-pressed={historyTab === 'received'} onClick={() => setHistoryTab('received')}>Medicines Received</button>
      </div>
      {historyTab === 'requests' ? <>
        {pastRequests.length > 1 && <label className="patient-request-history-selection">
          <span>Past Request</span>
          <select value={selectedPastRequest.id} onChange={(event) => setSelectedPastRequestId(event.target.value)}>
            {pastRequests.map((group) => <option key={group.id} value={group.id}>
              {[group.id, formatDate(group.createdAt), group.title].join(' · ')}
            </option>)}
          </select>
        </label>}
        {selectedPastRequest ? <RequestStatusCard key={selectedPastRequest.id} group={selectedPastRequest} {...requestActions} />
          : <p className="patient-medicine-empty">{loadError || (isLoading ? 'Loading past requests…' : 'No past medicine requests.')}</p>}
      </> : <>
        {distributionError && <p className="patient-request-message error" role="alert">{distributionError}</p>}
        {receivedMedicines.length ? <div className="patient-medicine-received-list">
          {receivedMedicines.map((item) => <article key={item.backendId}>
            <div><h3>{[item.medicineName, item.type, item.dosage].filter(Boolean).join(' · ')}</h3>
              <p>{item.facility} · {formatDate(item.distributedAtTimestamp || item.distributedAt)}</p>
              {item.instructions && <p className="patient-medicine-instructions">{item.instructions}</p>}
            </div>
            <strong>{item.quantity} received</strong>
          </article>)}
        </div> : !distributionError && <p className="patient-medicine-empty">{isLoading ? 'Loading medicines received…' : 'No medicine distributions recorded yet.'}</p>}
      </>}
    </PatientMedicineDialog>}

    {prescriptionId !== null && <PatientMedicineDialog title="Prescription" className="patient-medicine-prescription-dialog" onClose={() => setPrescriptionId(null)}>
      <PrescriptionFilePreview requestId={prescriptionId} hasPrescription showOpenInNewTab />
    </PatientMedicineDialog>}
    {referralStub && <PatientMedicineReferralStub request={referralStub} requests={requests} onClose={() => setReferralStubId(null)} />}
    {requestStub && <PatientMedicineRequestStub group={requestStub} onClose={() => setRequestStubCode(null)} />}
  </section>
}

export default PatientMedicineRequest
