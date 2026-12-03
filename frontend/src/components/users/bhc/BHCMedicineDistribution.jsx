import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import BHCFilterToolbar from './BHCFilterToolbar'
import BHCListHeader from './BHCListHeader'
import { useEffect, useMemo, useRef, useState } from 'react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  Eye,
  FileText,
  Filter,
  PackageCheck,
  Send,
  UserRound,
  X,
} from 'lucide-react'
import {
  acceptBhcPatientMedicineStock,
  fetchPatientMedicineDistributions,
  fetchMedicineInventory,
  groupPatientMedicineRequests,
  hasNamedPatientMedicine,
  lookupPatientMedicineRequest,
  medicineReferralBatchCode,
  medicineLotLabel,
  medicineFormulationLabel,
  needsBhcStockReview,
  patientMedicineRequestCode,
  releasePatientMedicineCart,
  fetchPatientMedicineRequests,
  patientReferralStage,
  referPatientMedicineCart,
  referUnavailablePatientMedicines,
  referWalkInForReview,
  updateMedicineRequest,
  updatePatientMedicineRequest,
} from '../../../services/medicines'
import { fetchPatients } from '../../../services/patients'
import BHCDistributionRecordsDialog from './BHCDistributionRecordsDialog'
import BHCMedicineReleaseDialog from './BHCMedicineReleaseDialog'
import BHCReferralReviewDialog from './BHCReferralReviewDialog'
import BHCRequestDetailsDialog from './BHCRequestDetailsDialog'
import { PrescriptionFilePreview, PrescriptionMedicineStocks } from './BHCPrescriptionReview'
import { PatientMedicineReferralStub } from './BHCReferralStub'
import MedicineRequestProgress from '../shared/MedicineRequestProgress'
import ReferralQrScanner from '../shared/ReferralQrScanner'
import pollWhileVisible from '../shared/pollWhileVisible'

const REQUEST_TABS = {
  pending: {
    label: 'Pending Request',
    rowAction: 'Review Request',
    statuses: [
      ['walk_in', 'Walk In'], ['requested', 'Requested'], ['seen', 'Seen'],
      ['available', 'Available'], ['not_available_at_bhc', 'Not Available at BHC'], ['not_available', 'Not Available'], ['ready_to_get', 'Ready to Get'],
    ],
  },
  done: { label: 'Done Request', rowAction: 'View Details', statuses: [['received', 'Received']] },
  pharmacy: {
    label: 'CHO Pharmacist Request',
    rowAction: 'View Referral',
    statuses: [['manual_review', 'Pending Review'], ['requested', 'Pending Acceptance'], ['approved', 'Accepted'], ['released', 'Completed'], ['not_available', 'Not Available'], ['cancelled', 'Cancelled']],
  },
}
const REQUEST_LOAD_ERROR = 'Unable to refresh patient medicine requests.'

const unavailableStatus = 'not_available_at_bhc'
const releaseStatuses = ['available', 'ready_to_get', 'walk_in', 'not_available', unavailableStatus, 'seen']
const needsStockAcceptance = (request) => needsBhcStockReview(request) && !request.acceptedBhcMedicine
const canMarkUnavailable = (request) => !request.pharmacyRequest && hasNamedPatientMedicine(request.medicineName)
  && request.rawStatus !== unavailableStatus && ['requested', ...releaseStatuses].includes(request.rawStatus)

function requestTab(request) {
  if (request.rawStatus === 'received') return 'done'
  if (request.pharmacyRequest || request.rawStatus === 'referred') return 'pharmacy'
  return 'pending'
}

function requestGroupTab(items) {
  const tabs = items.map(requestTab)
  if (tabs.includes('pending')) return 'pending'
  return tabs.includes('pharmacy') ? 'pharmacy' : 'done'
}

function pharmacyFilterStatus(referral) {
  if (referral?.manualReview && referral.rawStatus === 'requested') return 'manual_review'
  if (referral?.rawStatus === 'declined') return referral.status === 'Not Available' ? 'not_available' : 'cancelled'
  return patientReferralStage(referral?.rawStatus)
}

const formatDate = (value) => {
  if (!value) return ''
  return new Date(value).toLocaleDateString()
}

function BHCMedicineDistribution({ onDistributionSaved, initialTab = 'pending', initialPharmacyRequestId = null, initialWalkInRequest = null }) {
  const showSuccessToast = useSuccessToast()
  const [patients, setPatients] = useState([])
  const [distributions, setDistributions] = useState([])
  const [patientRequests, setPatientRequests] = useState(() => initialWalkInRequest ? [initialWalkInRequest] : [])
  const [activeTab, setActiveTab] = useState(initialTab)
  const [filters, setFilters] = useState({ search: '', status: '' })
  const [detailRequestId, setDetailRequestId] = useState(null)
  const requestsByTab = useMemo(() => {
    const items = { pending: [], done: [], pharmacy: [] }
    for (const request of patientRequests) items[requestTab(request)].push(request)
    return {
      pending: groupPatientMedicineRequests(items.pending),
      done: groupPatientMedicineRequests(items.done),
      pharmacy: groupPatientMedicineRequests(items.pharmacy).map((group) => {
        const statuses = group.items.map((item) => item.pharmacyRequest?.status || item.status)
        return { ...group, status: statuses.every((status) => status === statuses[0]) ? statuses[0] : 'In progress' }
      }),
    }
  }, [patientRequests])
  const detailRequest = patientRequests.find((request) => request.backendId === detailRequestId)
  const detailGroup = detailRequest && requestsByTab[requestTab(detailRequest)].find((group) => group.id === patientMedicineRequestCode(detailRequest))
  const isBatchReview = detailGroup?.items.length > 1
  const isWalkInReview = Boolean(detailRequest?.isWalkIn)
  const stockPanel = detailRequest && <PrescriptionMedicineStocks key={detailRequest.backendId} medicineName={detailRequest.medicineName} />
  const markedUnavailable = detailGroup?.items.filter((item) => item.rawStatus === unavailableStatus && !item.pharmacyRequest) || []
  const prescriptionRequest = detailRequest && (detailRequest.prescriptionUrl ? detailRequest
    : patientRequests.find((item) => item.prescriptionUrl && patientMedicineRequestCode(item) === detailGroup.id) || detailRequest)
  const requestedFormulation = [detailRequest?.type, detailRequest?.dosage].filter(Boolean).join(' · ')
  const canReviewStock = detailRequest && (releaseStatuses.includes(detailRequest.rawStatus) ||
    (detailRequest.rawStatus === 'requested' && needsBhcStockReview(detailRequest)))
  const canCancelReferral = detailRequest?.pharmacyRequest?.rawStatus === 'requested'
  const [updatingRequestId, setUpdatingRequestId] = useState(null)
  const [sendingMarkedReferrals, setSendingMarkedReferrals] = useState(false)
  const [reviewingMarkedReferrals, setReviewingMarkedReferrals] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [referralStub, setReferralStub] = useState(null)
  const [sentReferrals, setSentReferrals] = useState([])
  const [inventory, setInventory] = useState([])
  const [dispensing, setDispensing] = useState(() => initialWalkInRequest
    ? { request: initialWalkInRequest, initiallyReferring: false, fromDetails: false }
    : null)
  const releaseOpen = Boolean(dispensing && !dispensing.initiallyReferring)
  const recordsDialog = useRef(null)
  const requestCards = useRef(null)
  const requestWriteVersion = useRef(0)
  useEffect(() => {
    if (requestCards.current) requestCards.current.scrollTop = 0
  }, [activeTab, filters])

  useEffect(() => {
    if (!releaseOpen) return
    let active = true
    const stop = pollWhileVisible(async () => {
      try {
        const stocks = await fetchMedicineInventory()
        if (active) setInventory(stocks)
      } catch {
        // Keep the last stock snapshot. The release endpoint revalidates stock before deducting it.
      }
    }, 15000)
    return () => { active = false; stop() }
  }, [releaseOpen])

  useEffect(() => {
    let isMounted = true
    let resolveReferralLink = initialPharmacyRequestId != null
    const loadData = async () => {
      const [patientRows, distributionRows, inventoryRows] = await Promise.all([
        fetchPatients(),
        fetchPatientMedicineDistributions(),
        fetchMedicineInventory(),
      ])
      if (!isMounted) return
      setPatients(patientRows)
      setDistributions(distributionRows)
      setInventory(inventoryRows)
    }

    loadData().catch(() => {
      if (isMounted) setErrorMessage('Unable to load patient medicine distribution data.')
    })

    const stopPolling = pollWhileVisible(async () => {
      const version = requestWriteVersion.current
      try {
        const requests = await fetchPatientMedicineRequests()
        if (isMounted && version === requestWriteVersion.current) {
          setPatientRequests(requests)
          setErrorMessage((current) => current === REQUEST_LOAD_ERROR ? '' : current)
          if (resolveReferralLink) {
            resolveReferralLink = false
            const linked = requests.find((item) => String(item.pharmacyRequest?.backendId) === String(initialPharmacyRequestId))
            if (linked) {
              setActiveTab(requestTab(linked))
              setDetailRequestId(linked.backendId)
            }
          }
        }
      } catch {
        if (isMounted) setErrorMessage((current) => current || REQUEST_LOAD_ERROR)
      }
    }, 15000)

    return () => { isMounted = false; stopPolling() }
  }, [initialPharmacyRequestId])

  const activePatientRequests = useMemo(
    () => {
      const searchValue = filters.search.trim().toLowerCase()
      return requestsByTab[activeTab].filter((group) => {
        const values = [group.id, ...group.items.flatMap((request) => [
          request.id, request.patientName, request.barangay, request.medicineName, request.type, request.dosage,
          request.status, request.notes, request.pharmacyRequest?.id, request.pharmacyRequest?.status,
          medicineFormulationLabel(request.pharmacyRequest?.reviewedMedicine || {}),
          medicineReferralBatchCode(request.pharmacyRequest?.referralBatchId),
        ])]
        const matchesStatus = !filters.status || group.items.some((request) => (
          activeTab === 'pharmacy' ? pharmacyFilterStatus(request.pharmacyRequest) : request.rawStatus
        ) === filters.status)
        return matchesStatus && values.join(' ').toLowerCase().includes(searchValue)
      })
    },
    [activeTab, filters, requestsByTab],
  )

  const storeRequests = (updatedRequests) => {
    requestWriteVersion.current += 1
    setPatientRequests((current) => [...new Map(
      [...current, ...updatedRequests].map((request) => [request.backendId, request]),
    ).values()])
  }

  const storeRequest = (request) => storeRequests([request])

  const handleRequestStatusChange = async (request, status) => {
    setUpdatingRequestId(request.backendId)
    setErrorMessage('')

    try {
      const updatedRequest = await updatePatientMedicineRequest(request.backendId, { status })
      storeRequest(updatedRequest)
      return updatedRequest
    } catch {
      setErrorMessage('Unable to update patient medicine request status.')
      return null
    } finally {
      setUpdatingRequestId(null)
    }
  }

  const cancelChoReferral = async (request) => {
    const referral = request.pharmacyRequest
    if (referral?.rawStatus !== 'requested' || updatingRequestId != null || sendingMarkedReferrals) return
    setUpdatingRequestId(request.backendId)
    setErrorMessage('')
    try {
      const { bhc: cancelled } = await updateMedicineRequest(referral.backendId, { status: 'declined' })
      storeRequest({
        ...request,
        ...(request.rawStatus === 'referred' && { rawStatus: 'not_available', status: cancelled.status }),
        pharmacyRequest: {
          ...referral,
          rawStatus: cancelled.rawStatus,
          status: cancelled.status,
          declineReason: cancelled.declineReason,
          declineNotes: cancelled.declineNotes,
        },
      })
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to cancel the CHO referral.'))
    } finally {
      setUpdatingRequestId(null)
    }
  }

  const openRequestDetails = async (request) => {
    setDetailRequestId(request.backendId)
    if (request.rawStatus === 'requested') {
      await handleRequestStatusChange(request, 'seen')
    }
  }

  const scanRequest = async (code, signal) => {
    if (!/^(PMB|PMR|MRB)-[1-9][0-9]*$/.test(code)) return 'Scan a medicine request or referral stub with a PMB, PMR, or MRB code.'
    let items
    try {
      items = await lookupPatientMedicineRequest(code, signal)
    } catch (error) {
      if (signal.aborted) return
      return error.response?.status === 404 ? 'No medicine request matches this code at your BHC.' : 'Unable to look up this request. Try again.'
    }
    if (signal.aborted) return
    if (!items.length) return 'No medicine request matches this code at your BHC.'
    const exactMatches = items.filter((item) => item.id === code || medicineReferralBatchCode(item.pharmacyRequest?.referralBatchId) === code)
    const candidates = exactMatches.length ? exactMatches : items
    const tab = requestGroupTab(candidates)
    const request = candidates.find((item) => requestTab(item) === tab)
    storeRequests(items)
    setActiveTab(tab)
    setFilters({ search: patientMedicineRequestCode(request), status: '' })
    void openRequestDetails(request)
  }

  const showUpdatedRequestGroup = (updatedRequests, destination) => {
    const groupCode = patientMedicineRequestCode(updatedRequests[0])
    const updatedIds = new Set(updatedRequests.map((item) => item.backendId))
    const siblings = patientRequests.filter((item) => patientMedicineRequestCode(item) === groupCode && !updatedIds.has(item.backendId))
    storeRequests(updatedRequests)
    setActiveTab(destination || requestGroupTab([...siblings, ...updatedRequests]))
    setFilters({ search: '', status: '' })
  }

  const openRelease = (request = {}, { initiallyReferring = false, fromDetails = false } = {}) => {
    setDispensing({ request, initiallyReferring, fromDetails })
  }

  const openStockAction = async (request, initiallyReferring) => {
    const nextStatus = initiallyReferring ? 'not_available' : 'available'
    const keepCurrent = needsBhcStockReview(request) || request.rawStatus === nextStatus ||
      (!initiallyReferring && ['ready_to_get', 'walk_in'].includes(request.rawStatus)) || request.pharmacyRequest
    const updated = keepCurrent ? request : await handleRequestStatusChange(request, nextStatus)
    if (!updated) return
    setDetailRequestId(null)
    openRelease(updated, { initiallyReferring, fromDetails: true })
  }

  const closeRelease = () => {
    if (dispensing.fromDetails) setDetailRequestId(dispensing.request.backendId)
    setDispensing(null)
  }

  const acceptStock = async (request, inventoryId, quantity) => {
    const accepted = await acceptBhcPatientMedicineStock(request.backendId, inventoryId, quantity)
    storeRequest(accepted)
    setDispensing((current) => ({ ...current, request: accepted }))
  }

  const dispense = async (values) => {
    const released = await releasePatientMedicineCart(values)
    const quantities = new Map(released.map((item) => [item.medicineId, item.quantity]))
    setDistributions((current) => [...released, ...current])
    if (dispensing.request.backendId) {
      showUpdatedRequestGroup([{ ...dispensing.request, rawStatus: 'received', status: 'Received' }])
    }
    setInventory((current) => current.map((item) => quantities.has(item.medicineId)
      ? { ...item, stocks: Math.max(0, item.stocks - quantities.get(item.medicineId)) } : item))
    setDispensing(null)
    setErrorMessage('')
    showSuccessToast(released.length === 1 ? 'Medicine release saved.' : `${released.length} medicines released.`)
    released.forEach((distribution) => onDistributionSaved?.(distribution))
  }

  const refer = async (values) => {
    const referrals = await referPatientMedicineCart(values)
    showUpdatedRequestGroup(referrals, 'pharmacy')
    setDispensing(null)
    setErrorMessage('')
    showSuccessToast(referrals.length === 1 ? `${referrals[0].pharmacyRequest.id} sent to the CHO pharmacist.` : `${referrals.length} medicines referred to the CHO pharmacist.`)
    if (referrals.length === 1) setReferralStub(referrals[0])
    else setSentReferrals(referrals)
  }

  const reviewMarkedMedicines = () => {
    setReviewingMarkedReferrals({
      requestCode: detailGroup.id, prescriptionRequest,
      initialItems: markedUnavailable.map((item) => {
        const original = { name: item.medicineName, type: item.type, dosage: item.dosage, quantity: item.quantity }
        return { ...original, request_id: item.backendId, original }
      }),
    })
  }

  const finishReviewedReferral = (referrals) => {
    const [first] = referrals
    showUpdatedRequestGroup(referrals, 'pharmacy')
    setDetailRequestId(null)
    setDispensing(null)
    setReviewingMarkedReferrals(null)
    showSuccessToast(`${medicineReferralBatchCode(first.pharmacyRequest.referralBatchId)} sent to CHO Pharmacy with ${referrals.length} ${referrals.length === 1 ? 'medicine' : 'medicines'}.`)
    setReferralStub(first)
  }

  const referMarkedMedicines = async ({ items }) => {
    setSendingMarkedReferrals(true)
    setErrorMessage('')
    try {
      finishReviewedReferral(await referUnavailablePatientMedicines(items))
    } finally {
      setSendingMarkedReferrals(false)
    }
  }

  return (
    <div className="bhc-distribution-ui">
      <div className="bhc-page-heading">
        <div>
          <span>Medicine</span>
          <h1>Patient Medicine Distribution</h1>
        <p>Review patient medicine requests, prepare medicines, and save the distribution record.</p>
        </div>
      </div>

      <div className="bhc-distribution-header">
        <div className="bhc-list-tabs bhc-request-category-tabs" role="group" aria-label="Patient medicine request categories">
          {Object.entries(REQUEST_TABS).map(([tab, { label }]) => (
            <button key={tab} type="button" aria-pressed={activeTab === tab} aria-controls="bhc-distribution-requests"
              onClick={() => {
                if (activeTab === tab) return
                setActiveTab(tab)
                setFilters((current) => ({ ...current, status: '' }))
              }}>
              {label} <span>{requestsByTab[tab].length}</span>
            </button>
          ))}
        </div>
        <div className="department-toolbar" role="group" aria-label="Distribution actions">
          <button type="button" onClick={() => openRelease()}>Record patient medicine distribution</button>
          <button type="button" aria-haspopup="dialog" onClick={() => recordsDialog.current.showModal()}>Patient Distribution Records</button>
        </div>
      </div>

      {errorMessage && (
        <div className="patient-alert" role="alert">
          <AlertTriangle size={16} />
          {errorMessage}
        </div>
      )}
      {dispensing && <BHCMedicineReleaseDialog request={dispensing.request} patients={patients} inventory={inventory}
        initiallyReferring={dispensing.initiallyReferring} onClose={closeRelease} onAccept={acceptStock} onRelease={dispense} onRefer={refer}
        onReferForReview={async (values) => finishReviewedReferral(await referWalkInForReview(values))} />}
      <BHCFilterToolbar
        placeholder="Search request..."
        value={filters.search}
        onSearch={(value) => setFilters((current) => ({ ...current, search: value }))}
        active={filters.status}
        actions={<ReferralQrScanner onScan={scanRequest} title="Scan Medicine Request QR"
          description="Scan the code on a medicine request or referral stub, or upload a QR photo." />}
      >
        <label>
          <span>Status</span>
          <select
            value={filters.status}
            onChange={(event) => setFilters((current) => ({ ...current, status: event.target.value }))}
          >
            <option value="">All Statuses</option>
            {REQUEST_TABS[activeTab].statuses.map(([value, label]) => (
              <option value={value} key={value}>{label}</option>
            ))}
          </select>
        </label>
        <button className="filter-button" type="button" onClick={() => setFilters({ search: '', status: '' })}>
          <Filter size={15} />
          Reset Filter
        </button>
      </BHCFilterToolbar>

      <div id="bhc-distribution-requests" ref={requestCards} className="bhc-scroll-cards" role="region" aria-label={REQUEST_TABS[activeTab].label} tabIndex={0}>
        {activePatientRequests.length > 0 ? (
          <div className="bhc-card-table bhc-medicine-request-results" role="table" aria-label={REQUEST_TABS[activeTab].label}>
            <BHCListHeader columns={['Patient', 'Request ID', 'Status', 'Actions']} />
            {activePatientRequests.map((group) => {
              const request = group.items[0]
              return (
                <article className="track-chart-summary medicine-request-card" data-status={request.rawStatus} key={group.id} role="row">
                  <div className="bhc-list-identity" role="cell">
                    <div className="track-chart-avatar" aria-hidden="true"><UserRound size={22} /></div>
                    <div className="track-chart-identity">
                      <h2>{request.patientName}</h2>
                      {group.createdAt && (
                        <div className="track-chart-demographics">
                          <span>
                            <CalendarDays aria-hidden="true" />
                            <time dateTime={group.createdAt}>{formatDate(group.createdAt)}</time>
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="bhc-list-reference" role="cell">{group.id}</div>
                  <div className="bhc-list-status" role="cell">
                    <StatusBadge status={group.status} />
                  </div>
                  <div className="bhc-list-actions" role="cell">
                    <button className="chart-action" type="button" aria-haspopup="dialog" onClick={() => openRequestDetails(request)}>
                      <Eye size={14} aria-hidden="true" />{REQUEST_TABS[activeTab].rowAction}
                    </button>
                  </div>
                </article>
              )
            })}
          </div>
        ) : (
          <div className="patient-alert">
            <AlertTriangle size={16} />
            No medicine requests found in this tab.
          </div>
        )}
      </div>

      <BHCDistributionRecordsDialog dialogRef={recordsDialog} distributions={distributions} />
      {detailRequest && (
        <BHCRequestDetailsDialog title={isWalkInReview ? 'Walk-in Medicine Request' : 'Prescription Request'} context="Patient Medicine Distribution"
          className={`bhc-prescription-review${isWalkInReview ? ' bhc-walk-in-review' : isBatchReview ? ' bhc-prescription-review-batch' : ''}`} scrollBody
          requestCode={detailGroup.id} label="Patient medicine request details" onClose={() => { if (!sendingMarkedReferrals) setDetailRequestId(null) }}
          actions={<>
              {detailRequest.pharmacyRequest && (
                <button className="mc-modal-button mc-modal-secondary bhc-request-sheet-button" type="button" onClick={() => setReferralStub(detailRequest)}>
                  <FileText size={14} aria-hidden="true" />View Referral Stub
                </button>
              )}
              {canCancelReferral && (
                <button className="mc-modal-button mc-modal-danger" type="button" disabled={Boolean(updatingRequestId)} onClick={() => cancelChoReferral(detailRequest)}>
                  <X size={14} aria-hidden="true" />{isBatchReview ? 'Cancel Medicine' : 'Cancel Referral'}
                </button>
              )}
              {canReviewStock && (
                <button className="mc-modal-button mc-modal-primary bhc-request-sheet-button is-primary" disabled={Boolean(updatingRequestId) || sendingMarkedReferrals}
                  type="button" onClick={() => openStockAction(detailRequest, false)}>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  {needsStockAcceptance(detailRequest) ? 'Accept Stock' : 'Release Medicine'}
                </button>
              )}
              {!isBatchReview && canMarkUnavailable(detailRequest) && (
                <button className="mc-modal-button mc-modal-secondary bhc-request-sheet-button" disabled={Boolean(updatingRequestId) || sendingMarkedReferrals}
                  type="button" onClick={() => handleRequestStatusChange(detailRequest, unavailableStatus)}>
                  <X size={14} aria-hidden="true" /> Mark Not Available
                </button>
              )}
              {canReviewStock && !detailRequest.pharmacyRequest && !hasNamedPatientMedicine(detailRequest.medicineName) && (
                <button className="mc-modal-button mc-modal-secondary bhc-request-sheet-button" disabled={updatingRequestId === detailRequest.backendId}
                  type="button" onClick={() => openStockAction(detailRequest, true)}>
                  <Send size={14} aria-hidden="true" /> Refer to CHO Pharmacy
                </button>
              )}
              {markedUnavailable.length > 0 && (
                <button className="mc-modal-button mc-modal-primary" type="button"
                  disabled={Boolean(updatingRequestId) || sendingMarkedReferrals} onClick={reviewMarkedMedicines}>
                  {sendingMarkedReferrals ? 'Sending…' : `Refer to CHO Pharmacy (${markedUnavailable.length})`}
                </button>
              )}
              {detailRequest.rawStatus === 'available' && !needsBhcStockReview(detailRequest) && (
                <button
                  className="mc-modal-button mc-modal-secondary bhc-request-sheet-button"
                  disabled={updatingRequestId === detailRequest.backendId}
                  type="button"
                  onClick={() => handleRequestStatusChange(detailRequest, 'ready_to_get')}
                >
                  <CheckCircle2 size={14} />
                  Ready to Get
                </button>
              )}
          </>}
        >
          {errorMessage && <p className="patient-alert" role="alert">{errorMessage}</p>}
          <div className="bhc-prescription-review-grid">
            {!isWalkInReview && <PrescriptionFilePreview key={`${prescriptionRequest.backendId}:${prescriptionRequest.prescriptionUrl}`} requestId={prescriptionRequest.backendId}
              hasPrescription={Boolean(prescriptionRequest.prescriptionUrl)} showOpenInNewTab />}
            <div className="bhc-prescription-review-details">
              <div className="bhc-prescription-review-context">
                <div className="bhc-request-sheet-summary">
                  <div><span>Request Reference</span><strong>{detailGroup.id}</strong></div>
                  <div><span>Status</span><StatusBadge status={detailGroup.status} /></div>
                </div>
                {isBatchReview && (
                  <section>
                    <h3><PackageCheck size={16} aria-hidden="true" /> Medicines in this request</h3>
                    <div className="bhc-request-medicines" role="group" aria-label="Select a medicine to review">
                      {detailGroup.items.map((item) => (
                        <div className="bhc-request-medicine-row" key={item.backendId}>
                          <button className="bhc-request-medicine-option" type="button" aria-pressed={item.backendId === detailRequestId}
                            disabled={Boolean(updatingRequestId) || sendingMarkedReferrals} onClick={() => openRequestDetails(item)}>
                            <span><strong>{item.medicineName}</strong><small>{[item.type, item.dosage, `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</small></span>
                            <StatusBadge status={item.pharmacyRequest?.status || item.status} />
                          </button>
                          {canMarkUnavailable(item) && (
                            <button className="bhc-mark-unavailable" type="button" aria-label={`Mark Not Available for ${item.medicineName}`}
                              disabled={Boolean(updatingRequestId) || sendingMarkedReferrals} onClick={() => handleRequestStatusChange(item, unavailableStatus)}>
                              Mark Not Available
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  </section>
                )}
                <section className={isWalkInReview ? 'bhc-walk-in-patient-info' : undefined}>
                  <h3><UserRound size={16} aria-hidden="true" /> {isWalkInReview ? 'Patient & Visit Information' : 'Prescription Information'}</h3>
                  <dl>
                    <div><dt>Patient</dt><dd>{detailRequest.patientName}</dd></div>
                    <div><dt>Barangay</dt><dd>{detailRequest.barangay || 'Not recorded'}</dd></div>
                    <div>
                      <dt>{isWalkInReview && !hasNamedPatientMedicine(detailRequest.medicineName) ? 'Request Type' : 'Medicine / Request Type'}</dt>
                      <dd>{isWalkInReview && !hasNamedPatientMedicine(detailRequest.medicineName) ? 'Walk-in medicine distribution' : detailRequest.medicineName}{requestedFormulation && <small>{requestedFormulation}</small>}</dd>
                    </div>
                    <div>
                      <dt>{isWalkInReview ? 'Date Recorded' : 'Date Requested'}</dt>
                      <dd>{formatDate(detailRequest.createdAt) || 'Not recorded'}{(!isWalkInReview || hasNamedPatientMedicine(detailRequest.medicineName)) && <small>Requested quantity: {detailRequest.quantity}</small>}</dd>
                    </div>
                    {detailRequest.notes && <div className="bhc-request-sheet-notes"><dt>Notes</dt><dd>{detailRequest.notes}</dd></div>}
                    {detailRequest.acceptedBhcMedicine && <div className="bhc-request-accepted-stock"><dt>{detailRequest.rawStatus === 'received' ? 'Dispensed at BHC' : 'Accepted at BHC'}</dt>
                      <dd>{medicineLotLabel(detailRequest.acceptedBhcMedicine)} · {detailRequest.acceptedBhcQuantity} unit(s)</dd></div>}
                  </dl>
                </section>
                {!isBatchReview && !isWalkInReview && stockPanel}
                {detailRequest.pharmacyRequest && (
                  <section>
                    <h3>CHO Pharmacy Progress</h3>
                    <dl>
                      <div><dt>Pharmacy Request</dt><dd>{medicineReferralBatchCode(detailRequest.pharmacyRequest.referralBatchId) || detailRequest.pharmacyRequest.id}</dd></div>
                      <div><dt>Status</dt><dd><StatusBadge status={detailRequest.pharmacyRequest.status} /></dd></div>
                      {detailRequest.pharmacyRequest.reviewedMedicine?.name && (
                        <div><dt>BHC-Reviewed Medicine</dt><dd>{medicineFormulationLabel(detailRequest.pharmacyRequest.reviewedMedicine)} · {detailRequest.pharmacyRequest.quantity} unit(s)</dd></div>
                      )}
                      {detailRequest.pharmacyRequest.receivedAt && (
                        <div><dt>Completed On</dt><dd>{new Date(detailRequest.pharmacyRequest.receivedAt).toLocaleString('en-PH')}</dd></div>
                      )}
                      {detailRequest.pharmacyRequest.dispensedMedicine && <div><dt>Dispensed at CHO</dt>
                        <dd>{medicineLotLabel(detailRequest.pharmacyRequest.dispensedMedicine)} · {detailRequest.pharmacyRequest.quantity} unit(s)</dd></div>}
                    </dl>
                    <MedicineRequestProgress request={detailRequest.pharmacyRequest} />
                  </section>
                )}
              </div>
              {(isBatchReview || isWalkInReview) && stockPanel}
            </div>
          </div>
        </BHCRequestDetailsDialog>
      )}
      {reviewingMarkedReferrals && <BHCReferralReviewDialog {...reviewingMarkedReferrals}
        onClose={() => setReviewingMarkedReferrals(null)} onSend={referMarkedMedicines} />}
      {sentReferrals.length > 0 && (
        <BHCRequestDetailsDialog title="Medicine Referrals Sent" context="CHO Pharmacy" requestCode={`${sentReferrals.length} referrals`}
          onClose={() => setSentReferrals([])}>
          <p>Open a stub to view or print its QR code.</p>
          <ul className="bhc-patient-cart-lines bhc-sent-referrals">
            {sentReferrals.map((item) => (
              <li key={item.id}>
                <div><strong>{item.medicineName}</strong><small>{item.id} · Quantity: {item.quantity}</small></div>
                <button type="button" className="mc-modal-button mc-modal-secondary bhc-request-sheet-button" onClick={() => setReferralStub(item)}>
                  <FileText size={14} aria-hidden="true" /> View {item.id} stub
                </button>
              </li>
            ))}
          </ul>
        </BHCRequestDetailsDialog>
      )}
      {referralStub && <PatientMedicineReferralStub request={referralStub} requests={patientRequests} onClose={() => setReferralStub(null)} />}
    </div>
  )
}

export default BHCMedicineDistribution
