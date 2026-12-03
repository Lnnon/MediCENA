import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import { useMemo, useRef, useState } from 'react'
import { CheckCircle2, ClipboardList, Eye, PackageCheck, Truck, X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import {
  fetchMedicineRequestsForCho, fetchReferredPatientPrescription, hasUsableMedicineStock, medicineFormulationLabel,
  medicineLotLabel, medicineReferralBatchCode, normalizeMedicineName, patientReferralStage,
} from '../../../services/medicines'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import { MedicineStocksPanel, PrescriptionFilePreview } from '../bhc/BHCPrescriptionReview'
import MedicineCardList, { MedicineCardIdentity, MedicineCardText } from '../shared/MedicineCardList'
import MedicineRequestProgress from '../shared/MedicineRequestProgress'
import SupplyReceiptHistory from '../shared/SupplyReceiptHistory'
import ReferralQrScanner from '../shared/ReferralQrScanner'
import MedicineTypeFilters from '../pharmacist/MedicineTypeFilters'
import DoctorPrescriptions from '../pharmacist/DoctorPrescriptions'
import '../pharmacist/PharmacistRequestList.css'

const tabStatuses = { current: ['dispatched'], new: ['requested', 'approved'], past: ['released', 'declined'] }
const requestTabs = [['bhc', 'BHC Requests'], ['patients', 'Patient Requests'], ['prescriptions', 'Doctor Prescriptions']]
const bhcStatusTabs = [['new', 'New'], ['current', 'In Progress'], ['past', 'History']]
const emptyFilters = { search: '', barangay: '', date: '', type: '', dosage: '' }
const canDecline = (request) => ['requested', 'approved'].includes(request.rawStatus)
const formulationLabel = (request) => [request.type, request.dosage].filter(Boolean).join(' · ')
const belongsToTab = (request, tab) => tab === 'patients'
  ? Boolean(request.patientRequestId)
  : !request.patientRequestId && tabStatuses[tab]?.includes(request.rawStatus)
const isSupplyAwaitingDispatch = (request) => request && belongsToTab(request, 'new')
const requestStatusLabel = (request) => request.openDiscrepancy ? 'Needs Review'
  : belongsToTab(request, 'current') ? 'Awaiting BHC Receipt' : request.status
const referralReference = (request) => request.referralBatchId ? medicineReferralBatchCode(request.referralBatchId) : request.id

const medicineEntryLabels = {
  bhc: 'BHC Worker-entered Medicine',
  patient: 'Patient-entered Medicine',
}

function stockUnavailableMessage(request, recordedLots, usableLots) {
  if (!recordedLots.length) return `There is no CHO inventory record for ${request.medicine}.`
  if (!usableLots.length) return recordedLots.some((item) => item.stocks > 0)
    ? `All CHO lots with stock for ${request.medicine} have expired.`
    : `${request.medicine} is out of stock at CHO Pharmacy.`
  if (!usableLots.some((item) => item.stocks >= request.quantity)) {
    return `No usable lot has the full requested quantity of ${request.quantity}.`
  }
  return ''
}

function CHOMedicineRequests({
  requests, inventory, prescriptions = [], onPrescriptionsSaved, onUpdateRequestStatus, onDispatchReferralBatch,
  onCheckAvailability, onReviewSupplyReceipt, selectedTab, onRequestTabChange,
}) {
  const [requestTab, setRequestTab] = useState('new')
  const activeTab = selectedTab || requestTab
  const patientRequestTab = activeTab === 'patients'
  const activeCategory = patientRequestTab || activeTab === 'prescriptions' ? activeTab : 'bhc'
  const [filters, setFilters] = useState(emptyFilters)
  const [selectedRequestId, setSelectedRequestId] = useState(null)
  const [selectionId, setSelectionId] = useState(null)
  const [confirmedSelection, setConfirmedSelection] = useState(false)
  const [changingSelection, setChangingSelection] = useState(false)
  const [selectionError, setSelectionError] = useState('')
  const [scannedRequests, setScannedRequests] = useState([])
  const [completionRequestId, setCompletionRequestId] = useState(null)
  const [batchDispatch, setBatchDispatch] = useState(null)
  const showSuccessToast = useSuccessToast()
  const [declineAction, setDeclineAction] = useState(null)
  const [declineNotes, setDeclineNotes] = useState('')
  const [declineError, setDeclineError] = useState('')
  const [receiptReviewNotes, setReceiptReviewNotes] = useState('')
  const [availabilityMessage, setAvailabilityMessage] = useState('')
  const [isUpdating, setIsUpdating] = useState(false)
  const stockByMedicine = useMemo(() => new Map(inventory.map((item) => [item.medicineId, item.stocks])), [inventory])
  const getAvailableStock = (request) => request.availableStock ?? stockByMedicine.get(request.medicineId) ?? 0
  const availableRequests = useMemo(() => {
    const currentIds = new Set(requests.map((request) => request.id))
    return [...scannedRequests.filter((request) => !currentIds.has(request.id)), ...requests]
  }, [requests, scannedRequests])
  const referralBatches = useMemo(() => {
    const batches = new Map()
    for (const request of availableRequests) {
      if (!request.referralBatchId) continue
      if (!batches.has(request.referralBatchId)) batches.set(request.referralBatchId, [])
      batches.get(request.referralBatchId).push(request)
    }
    for (const items of batches.values()) items.sort((a, b) => a.backendId - b.backendId)
    return batches
  }, [availableRequests])
  const getTabCount = (tab) => {
    if (tab === 'prescriptions') return prescriptions.filter((prescription) => prescription.consultation != null && !prescription.dispensed_at).length
    const tabRequests = availableRequests.filter((request) =>
      (tab === 'bhc' ? belongsToTab(request, 'new') || belongsToTab(request, 'current') : belongsToTab(request, tab))
      && !(tab === 'patients' && ['released', 'declined'].includes(request.rawStatus)),
    )
    return new Set(tabRequests.map(referralReference)).size
  }
  const selectedRequest = availableRequests.find((request) => request.id === selectedRequestId)
  const reviewingSupply = isSupplyAwaitingDispatch(selectedRequest)
  const dispatchLot = reviewingSupply ? selectedRequest.dispatchLot : null
  const selectedBatch = referralBatches.get(selectedRequest?.referralBatchId) || []
  const acceptedBatchItems = selectedBatch.filter((item) => item.rawStatus === 'approved')
  const showPrescription = selectedRequest?.patientRequestId && selectedRequest.hasPrescription
  const canSelectStock = selectedRequest?.patientRequestId && (
    selectedRequest.rawStatus === 'requested' || (selectedRequest.rawStatus === 'approved'
      && (selectedRequest.selectedMedicine || selectedRequest.referralBatchId) && changingSelection)
  )
  const recordedLots = canSelectStock ? inventory.filter((item) =>
    normalizeMedicineName(item.name) === normalizeMedicineName(selectedRequest.medicine)) : []
  const matchingLots = recordedLots.filter(hasUsableMedicineStock)
  const stockUnavailable = canSelectStock ? stockUnavailableMessage(selectedRequest, recordedLots, matchingLots) : ''
  const eligibleLots = matchingLots.filter((item) => item.stocks >= selectedRequest.quantity)
  const chosenLot = eligibleLots.find((item) => item.backendId === selectionId)
  const completionRequest = availableRequests.find((request) => request.id === completionRequestId)
  const declineRequest = availableRequests.find((request) => request.id === declineAction?.id)
  const declineLabel = declineAction?.reason === 'cancelled' ? 'Cancel Referral'
    : declineAction?.reason === 'out_of_stock' ? 'Mark as Not Available' : 'Decline Request'
  const register = useRef(null)
  const stockConfirmation = useRef(null)
  const resetListScroll = () => {
    if (register.current) register.current.scrollTop = 0
  }

  const changeRequestTab = (key) => {
    if (tabStatuses[key]) setRequestTab(key)
    onRequestTabChange(key, { loading: false })
    setFilters(emptyFilters)
    resetListScroll()
  }

  const openRequestReview = (request) => {
    setSelectionId(null)
    setConfirmedSelection(false)
    setChangingSelection(false)
    setSelectionError('')
    setAvailabilityMessage('')
    setReceiptReviewNotes('')
    setSelectedRequestId(request.id)
  }

  const choosePatientStock = (item) => {
    if (item.backendId !== selectionId) {
      setSelectionId(item.backendId)
      setConfirmedSelection(false)
      setSelectionError('')
    }
    requestAnimationFrame(() => stockConfirmation.current?.scrollIntoView({ block: 'nearest' }))
  }

  const scanRequest = async (code, signal) => {
    if (!/^(PMR|MRB)-[1-9][0-9]*$/.test(code)) return 'Scan a patient medicine referral stub with a PMR or MRB code.'
    let latestRequests
    try {
      latestRequests = await fetchMedicineRequestsForCho()
    } catch {
      return 'Unable to refresh medicine requests. Check your connection and try again.'
    }
    if (signal.aborted) return
    const match = latestRequests.find((request) => request.patientRequestId &&
      (code === `PMR-${request.patientRequestId}` || code === referralReference(request)))
    if (!match) return 'No patient medicine request matched this code.'
    onRequestTabChange('patients', { loading: false })
    setFilters({ ...emptyFilters, search: match.referralBatchId ? referralReference(match) : code })
    resetListScroll()
    setScannedRequests(match.referralBatchId ? latestRequests.filter((request) => request.referralBatchId === match.referralBatchId) : [match])
    openRequestReview(match)
  }

  const refreshScannedRequests = (updated) => {
    const byId = new Map(updated.map((request) => [request.id, request]))
    setScannedRequests((current) => current.map((request) => byId.get(request.id) || request))
  }

  const acceptPatientStock = async () => {
    if (isUpdating || !canSelectStock || !confirmedSelection || !chosenLot) return
    setIsUpdating(true)
    setSelectionError('')
    try {
      const updated = await onUpdateRequestStatus(selectedRequest.backendId, {
        status: 'approved', inventory_selection: chosenLot.backendId,
        ...(selectedRequest.manualReview && { prescription_verified: true }),
      })
      refreshScannedRequests([updated])
      if (selectedRequest.referralBatchId) openRequestReview(updated)
      else setSelectedRequestId(null)
    } catch (error) {
      setSelectionError(getApiErrorMessage(error, 'Unable to save the stock selection. Check stock and try again.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const openDeclineForm = (request, reason) => {
    setDeclineAction({ id: request.id, reason })
    setDeclineNotes('')
    setDeclineError('')
  }

  const decline = async (event) => {
    event.preventDefault()
    if (isUpdating || !declineRequest || !canDecline(declineRequest)) return
    setIsUpdating(true)
    setDeclineError('')
    try {
      const updated = await onUpdateRequestStatus(declineRequest.backendId, {
        status: 'declined',
        decline_notes: declineNotes.trim(),
        ...(declineAction.reason && { decline_reason: declineAction.reason }),
      })
      refreshScannedRequests([updated])
      if (!declineRequest.patientRequestId) setSelectedRequestId(null)
      setDeclineAction(null)
    } catch (error) {
      setDeclineError(getApiErrorMessage(error, 'Unable to update this request. Refresh and retry.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const tabRequests = useMemo(() => availableRequests.filter((request) => belongsToTab(request, activeTab)), [availableRequests, activeTab])
  const barangays = [...new Set(tabRequests.map((request) => request.barangay))]

  const filteredRequests = useMemo(() => {
    const searchText = filters.search.trim().toLowerCase()
    return tabRequests.filter((request) => {
      const matchesSearch = [
        request.id, referralReference(request), request.bhc, request.medicine, request.requestedBy, request.patientName,
        request.patientRequestId && `PMR-${request.patientRequestId}`,
      ].some((value) => String(value || '').toLowerCase().includes(searchText))

      return (
        matchesSearch &&
        (!filters.barangay || request.barangay === filters.barangay) &&
        (!filters.date || request.date === filters.date) &&
        (!filters.type || request.type === filters.type) &&
        (!filters.dosage || request.dosage === filters.dosage)
      )
    })
  }, [filters, tabRequests])

  const updateFilter = (field, value) => {
    resetListScroll()
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  const groupedRows = []
  const visibleBatches = new Set()
  for (const request of filteredRequests) {
    const items = referralBatches.get(request.referralBatchId)
    if (!items || items.length === 1) {
      groupedRows.push(request)
    } else if (!visibleBatches.has(request.referralBatchId)) {
      visibleBatches.add(request.referralBatchId)
      groupedRows.push({
        ...request, batchItems: items,
        status: items.every((item) => item.status === request.status) ? request.status
          : items.every((item) => ['released', 'declined'].includes(item.rawStatus)) ? 'Completed' : 'In progress',
      })
    }
  }

  const openCompletionForm = (request) => {
    setCompletionRequestId(request.id)
    setAvailabilityMessage('')
  }

  const openBatchDispatch = (request, returnToReview = false) => {
    const items = referralBatches.get(request.referralBatchId).filter((item) => item.rawStatus === 'approved')
    setBatchDispatch({ id: request.referralBatchId, items, reviewId: returnToReview ? request.id : null })
    setSelectedRequestId(null)
    setAvailabilityMessage('')
  }

  const closeBatchDispatch = () => {
    const review = availableRequests.find((request) => request.id === batchDispatch.reviewId)
    if (review) openRequestReview(review)
    setBatchDispatch(null)
  }

  const currentAcceptedItems = (referralBatches.get(batchDispatch?.id) || []).filter((item) => item.rawStatus === 'approved')
  const batchChanged = batchDispatch && (
    currentAcceptedItems.length !== batchDispatch.items.length || batchDispatch.items.some((item, index) => (
      currentAcceptedItems[index].id !== item.id ||
      currentAcceptedItems[index].selectedMedicine?.medicineId !== item.selectedMedicine?.medicineId
    ))
  )
  const batchQuantities = new Map()
  for (const item of batchDispatch?.items || []) {
    const id = item.selectedMedicine?.medicineId
    if (id) batchQuantities.set(id, (batchQuantities.get(id) || 0) + item.quantity)
  }
  const batchStockIssue = batchDispatch?.items.find((item) => {
    const id = item.selectedMedicine?.medicineId
    return !id || !inventory.some((lot) => lot.medicineId === id && hasUsableMedicineStock(lot) && lot.stocks >= batchQuantities.get(id))
  })

  const handleBatchDispatchSubmit = async (event) => {
    event.preventDefault()
    if (isUpdating || !batchDispatch?.items.length || batchChanged || batchStockIssue) return
    setIsUpdating(true)
    setAvailabilityMessage('')
    try {
      const dispatched = await onDispatchReferralBatch(batchDispatch.id, batchDispatch.items)
      refreshScannedRequests(dispatched)
      closeBatchDispatch()
      showSuccessToast(`Dispatched ${dispatched.length} ${dispatched.length === 1 ? 'medicine' : 'medicines'} from ${medicineReferralBatchCode(batchDispatch.id)}.`)
    } catch (error) {
      setAvailabilityMessage(getApiErrorMessage(error, 'Unable to dispatch these medicines. Review the referral and try again.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const canComplete = (request) => request.patientRequestId && patientReferralStage(request.rawStatus) === 'approved'
  const hasStockToComplete = (request) => {
    if (request.selectedMedicine) {
      return inventory.some((item) => item.medicineId === request.selectedMedicine.medicineId &&
        hasUsableMedicineStock(item) && item.stocks >= request.quantity)
    }
    return request.rawStatus === 'dispatched' || getAvailableStock(request) >= request.quantity
  }

  const handleCompletionSubmit = async (event) => {
    event.preventDefault()
    if (isUpdating || !completionRequest || !canComplete(completionRequest) || !hasStockToComplete(completionRequest)) return
    setIsUpdating(true)
    setAvailabilityMessage('')
    try {
      const updated = await onUpdateRequestStatus(completionRequest.backendId, { status: 'released' })
      refreshScannedRequests([updated])
      setCompletionRequestId(null)
    } catch (error) {
      setAvailabilityMessage(getApiErrorMessage(error, 'Unable to complete this referral. Refresh and retry.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const dispatchSupply = async () => {
    if (isUpdating || !reviewingSupply || !dispatchLot) return
    setIsUpdating(true)
    setAvailabilityMessage('')
    try {
      await onUpdateRequestStatus(selectedRequest.backendId, { status: 'dispatched', inventory_selection: dispatchLot.inventoryId })
      setSelectedRequestId(null)
      showSuccessToast(`${selectedRequest.id} was dispatched. Track BHC receipt in In Progress.`)
    } catch (error) {
      setAvailabilityMessage(getApiErrorMessage(error, 'Unable to dispatch this request. Review the current stock and try again.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const resolveDiscrepancy = async () => {
    const report = selectedRequest?.openDiscrepancy
    const notes = receiptReviewNotes.trim()
    if (!report || !notes || isUpdating) return
    setIsUpdating(true)
    setAvailabilityMessage('')
    try {
      await onReviewSupplyReceipt(selectedRequest.backendId, report.id, notes)
      setSelectedRequestId(null)
      showSuccessToast(`${selectedRequest.id} was reopened for BHC receipt.`)
    } catch (error) {
      setAvailabilityMessage(getApiErrorMessage(error, 'Unable to reopen the receipt.'))
    } finally {
      setIsUpdating(false)
    }
  }

  const columns = [
    { label: 'Request ID', render: (request) => <MedicineCardIdentity icon={ClipboardList} value={referralReference(request)} /> },
    { label: 'BHC / Barangay', render: (request) => <MedicineCardText value={request.bhc} detail={request.barangay} /> },
    { label: 'Medicine Request', render: (request) => request.batchItems
      ? <MedicineCardText value={`${request.batchItems.length} medicines`} detail={request.batchItems.map((item) => item.medicine).join(', ')} emphasized />
      : <MedicineCardText value={request.medicine} detail={[formulationLabel(request), `Qty: ${request.quantity}`].filter(Boolean).join(' · ')} emphasized /> },
    patientRequestTab
      ? { label: 'Patient', render: (request) => <MedicineCardText value={request.patientName} detail={request.batchItems ? undefined : `PMR-${request.patientRequestId}`} /> }
      : { label: 'Requested By', render: (request) => <MedicineCardText value={request.requestedBy} /> },
    { label: 'Date', render: (request) => <MedicineCardText value={request.date ? new Date(request.date).toLocaleDateString() : '—'} /> },
    {
      label: 'Status',
      render: (request) => (
        <div>
          <StatusBadge status={request.rawStatus}>{requestStatusLabel(request)}</StatusBadge>
          {isSupplyAwaitingDispatch(request) && (request.dispatchLot
            ? <small className="pharma-stock-ready">Stock ready</small>
            : <small className="pharma-stock-warning">Matching lot: {getAvailableStock(request).toLocaleString('en-PH')} / {request.quantity.toLocaleString('en-PH')}</small>)}
          {!request.batchItems && canComplete(request) && !hasStockToComplete(request) &&
            <small className="pharma-stock-warning">{request.selectedMedicine ? 'Selected stock unavailable' : 'Matching stock unavailable'}</small>}
        </div>
      ),
    },
    {
      label: 'Actions',
      render: (request) => {
        if (request.patientRequestId) {
          const items = request.batchItems || [request]
          const pending = items.find((item) => item.rawStatus === 'requested')
          const accepted = items.find((item) => item.rawStatus === 'approved')
          const dispatched = items.find((item) => item.rawStatus === 'dispatched')
          const next = pending || accepted || dispatched
          const opensDispatch = next && !pending
          const ActionIcon = pending ? ClipboardList : opensDispatch ? Truck : Eye
          const actionLabel = pending ? 'Review Request' : accepted ? 'Dispatch' : dispatched ? 'Complete' : 'View Details'
          return (
            <div className="cho-request-actions">
              <button className={opensDispatch ? 'request-approve-button' : 'request-view-button'} type="button" disabled={isUpdating}
                onClick={() => {
                  if (!opensDispatch) openRequestReview(next || request)
                  else if (accepted?.referralBatchId) openBatchDispatch(accepted)
                  else openCompletionForm(next)
                }}>
                <ActionIcon size={13} aria-hidden="true" />{actionLabel}
              </button>
            </div>
          )
        }

        return (
          <div className="cho-request-actions">
            {isSupplyAwaitingDispatch(request) ? (
              <button className="request-approve-button" type="button" disabled={isUpdating} onClick={() => openRequestReview(request)}>
                <Truck size={13} aria-hidden="true" />Review &amp; Dispatch
              </button>
            ) : (
              <button className="request-view-button" type="button" onClick={() => openRequestReview(request)}>
                <Eye size={13} aria-hidden="true" />{request.openDiscrepancy ? 'Review Discrepancy' : 'View Details'}
              </button>
            )}
          </div>
        )
      },
    },
  ]

  const patientDetails = selectedRequest?.patientRequestId && (
    <>
      <div><dt>Patient</dt><dd>{selectedRequest.patientName}</dd></div>
      <div><dt>Patient Request ID</dt><dd>PMR-{selectedRequest.patientRequestId}</dd></div>
    </>
  )
  const healthCenterDetails = selectedRequest && (
    <>
      <div><dt>BHC</dt><dd>{selectedRequest.bhc || 'Not recorded'}</dd></div>
      <div><dt>Barangay</dt><dd>{selectedRequest.barangay || 'Not recorded'}</dd></div>
      <div><dt>Requested By</dt><dd>{selectedRequest.requestedBy || 'Not recorded'}</dd></div>
      <div><dt>Request Date</dt><dd>{selectedRequest.date ? new Date(selectedRequest.date).toLocaleDateString('en-PH') : 'Not recorded'}</dd></div>
    </>
  )
  const requestProgress = selectedRequest && (
    <section>
      <h3>Request Progress</h3>
      <MedicineRequestProgress request={selectedRequest} />
    </section>
  )

  return (
    <div className="pharmacist-request-list pharmacist-medicine-list">
      <div className="cho-page-heading">
        <div>
          <span>Medicine</span>
          <h1>Medicine Requests</h1>
          <p>Review medicine requests and doctor prescriptions.</p>
        </div>
      </div>
      <div className="pharma-request-tabs" role="group" aria-label="Medicine request categories">
        {requestTabs.map(([key, label]) => {
          const count = getTabCount(key)
          return <button type="button" key={key} aria-pressed={activeCategory === key}
            onClick={() => changeRequestTab(key === 'bhc' ? requestTab : key)}>
            {label}{count > 0 && <span className="pharma-request-count" title="Active requests">{count}</span>}
          </button>
        })}
      </div>
      {activeCategory === 'bhc' && <div className="pharma-request-status-row">
        <span>BHC request status</span>
        <div className="pharma-request-status-filters" role="group" aria-label="BHC request status">
          {bhcStatusTabs.map(([key, label]) => {
            const count = getTabCount(key)
            return <button type="button" key={key} aria-pressed={activeTab === key} onClick={() => changeRequestTab(key)}>
              {label}{count > 0 && <span className="pharma-request-count">{count}</span>}
            </button>
          })}
        </div>
      </div>}
      {activeTab === 'prescriptions' ? (
        <DoctorPrescriptions prescriptions={prescriptions} inventory={inventory} onSaved={onPrescriptionsSaved} />
      ) : (
        <>
          <BHCFilterToolbar
            placeholder="Search request..."
            value={filters.search}
            onSearch={(value) => updateFilter('search', value)}
            active={Boolean(filters.barangay || filters.date || filters.type || filters.dosage)}
            actions={<ReferralQrScanner onScan={scanRequest} />}
          >
            <label>
              Barangay
              <select value={filters.barangay} onChange={(event) => updateFilter('barangay', event.target.value)}>
                <option value="">All Barangay</option>
                {barangays.map((barangay) => <option key={barangay}>{barangay}</option>)}
              </select>
            </label>
            <MedicineTypeFilters medicines={tabRequests} filters={filters} onChange={updateFilter} />
            <label>
              Date
              <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
            </label>
            <button type="button" onClick={() => { setFilters(emptyFilters); resetListScroll() }}>Reset Filters</button>
          </BHCFilterToolbar>
          <p className="pharma-request-result-count" role="status">{groupedRows.length} {groupedRows.length === 1 ? 'request' : 'requests'}</p>
          <MedicineCardList title={patientRequestTab ? 'Patient Requests' : 'Request List'} columns={columns} rows={groupedRows} listRef={register}>
            {!filteredRequests.length && <p role="status">{patientRequestTab ? 'No patient medicine referrals found.' : 'No medicine requests found.'}</p>}
          </MedicineCardList>

          {selectedRequest && !declineRequest && (
            <div className="patient-modal-backdrop" role="presentation">
              <section aria-modal="true" role="dialog" className={`mc-modal mc-modal-workflow patient-modal pharma-request-view${selectedRequest.patientRequestId ? '' : ' pharma-supply-review'}`} aria-labelledby="pharma-request-title">
                <header className="mc-modal-header">
                  <div>
                    <span className="pharma-form-eyebrow">City Health Office · Pharmacy</span>
                    <h2 id="pharma-request-title">{selectedRequest.patientRequestId ? 'Patient Medicine Referral' : reviewingSupply ? 'Review BHC Supply Request' : 'Medicine Supply Request'}</h2>
                    <p className="pharma-request-meta">
                      <span>{referralReference(selectedRequest)}</span>
                      <StatusBadge status={selectedRequest.rawStatus}>{requestStatusLabel(selectedRequest)}</StatusBadge>
                    </p>
                  </div>
                  <button className="mc-modal-close" type="button" aria-label="Close request details" disabled={isUpdating} onClick={() => setSelectedRequestId(null)}>
                    <X size={18} />
                  </button>
                </header>
                <div className={`mc-modal-scroll pharma-request-sheet${showPrescription ? ' bhc-prescription-review-grid' : ''}`}>
                  {showPrescription && (
                    <div className="mc-modal-workflow-column">
                      <PrescriptionFilePreview key={selectedRequest.backendId} requestId={selectedRequest.backendId}
                        hasPrescription fetchPrescription={fetchReferredPatientPrescription} showOpenInNewTab />
                      {requestProgress}
                    </div>
                  )}
                  <div className={showPrescription ? 'mc-modal-workflow-column' : 'mc-modal-workflow-grid pharma-request-details'}>
                    {showPrescription ? (
                      <section className="pharma-referral-particulars">
                        <h3>Patient &amp; Requesting Health Center</h3>
                        <dl>{patientDetails}{healthCenterDetails}</dl>
                      </section>
                    ) : (
                      <div className="mc-modal-workflow-column">
                        {selectedRequest.patientRequestId && <section><h3>Patient</h3><dl>{patientDetails}</dl></section>}
                        <section><h3>Requesting Health Center</h3><dl>{healthCenterDetails}</dl></section>
                        {requestProgress}
                      </div>
                    )}
                    <div className="mc-modal-workflow-column">
                      {selectedBatch.length > 1 && (
                        <section>
                          <h3>Medicines in this referral</h3>
                          <div className="bhc-request-medicines" role="group" aria-label="Select a referred medicine">
                            {selectedBatch.map((item) => (
                              <button key={item.id} className="bhc-request-medicine-option" type="button"
                                aria-pressed={item.id === selectedRequestId} disabled={isUpdating} onClick={() => openRequestReview(item)}>
                                <span><strong>{item.medicine}</strong><small>{[formulationLabel(item), `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</small></span>
                                <StatusBadge status={item.status} />
                              </button>
                            ))}
                          </div>
                        </section>
                      )}
                      <section className="pharma-referred-medicine">
                        <h3>{selectedRequest.reviewedMedicine?.name ? 'BHC-Reviewed Medicine' : selectedRequest.patientRequestId ? 'Referred Medicine' : 'Requested Medicine'}</h3>
                        <dl>
                          <div><dt>Medicine Name</dt><dd>{selectedRequest.medicine}</dd></div>
                          <div><dt>Form / Strength</dt><dd>{formulationLabel(selectedRequest) || 'Not recorded'}</dd></div>
                          <div><dt>Requested Quantity</dt><dd>{selectedRequest.quantity.toLocaleString('en-PH')} unit(s)</dd></div>
                          {selectedRequest.patientMedicine && <div>
                            <dt>{medicineEntryLabels[selectedRequest.patientMedicine.entered_by_role] || 'Original Medicine Entry'}</dt>
                            <dd>{medicineFormulationLabel(selectedRequest.patientMedicine)} · {selectedRequest.patientMedicine.quantity} unit(s)</dd>
                          </div>}
                        </dl>
                        {selectedRequest.patientRequestId && canDecline(selectedRequest) && (
                          <div className="pharma-referral-close-actions" role="group" aria-label="Close this medicine referral">
                            <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating}
                              onClick={() => openDeclineForm(selectedRequest, 'out_of_stock')}>Mark as Not Available</button>
                            <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating}
                              onClick={() => openDeclineForm(selectedRequest, 'cancelled')}>Cancel Referral</button>
                          </div>
                        )}
                      </section>
                      {reviewingSupply && (
                        <section className="pharma-supply-stock">
                          <h3><PackageCheck size={15} aria-hidden="true" />Pharmacy Stock</h3>
                          <dl>
                            <div><dt>{dispatchLot ? 'Available in dispatch lot' : 'Available in one matching lot'}</dt>
                              <dd><strong>{(dispatchLot?.quantity ?? getAvailableStock(selectedRequest)).toLocaleString('en-PH')}</strong> unit(s)</dd></div>
                            {dispatchLot && <>
                              <div><dt>Expiry</dt><dd>{dispatchLot.expiry || 'Not recorded'}</dd></div>
                              {dispatchLot.batch && <div><dt>Batch</dt><dd>{dispatchLot.batch}</dd></div>}
                            </>}
                          </dl>
                          {availabilityMessage ? <p className="patient-alert" role="alert">{availabilityMessage}</p> : dispatchLot
                            ? <p>Confirm when these medicines are handed over for delivery to the BHC.</p>
                            : <p role="status">No matching lot has the full requested quantity.</p>}
                        </section>
                      )}
                      {selectedRequest.selectedMedicine && (
                        <section>
                          <h3>{selectedRequest.receivedAt ? 'Dispensed medicine' : 'Accepted CHO stock'}</h3>
                          <p>{medicineLotLabel(selectedRequest.selectedMedicine)} · {selectedRequest.quantity} unit(s)</p>
                        </section>
                      )}
                      {canSelectStock && (
                        <MedicineStocksPanel key={selectedRequest.backendId} medicineName={selectedRequest.medicine}
                          inventory={inventory} facility="CHO Pharmacy" renderLotAction={(item) => {
                            if (!eligibleLots.includes(item)) return null
                            const selected = item.backendId === selectionId
                            return <button className="mc-modal-button mc-modal-secondary pharma-select-stock-lot" type="button"
                              aria-label={`${selected ? 'Selected' : 'Select lot for'} ${medicineLotLabel(item)}`} aria-pressed={selected}
                              disabled={isUpdating} onClick={() => choosePatientStock(item)}>
                              {selected ? 'Selected' : 'Select Lot'}
                            </button>
                          }}>
                          <div className="pharma-patient-stock">
                            {!stockUnavailable && !chosenLot && <p>Click <strong>Select Lot</strong> on a stock row for {selectedRequest.medicine} to review and accept it.</p>}
                            {chosenLot && (
                              <div ref={stockConfirmation} className="pharma-stock-chosen">
                                <p><strong>Selected stock</strong> · {medicineLotLabel(chosenLot)}</p>
                                <label className="pharma-stock-confirmation">
                                  <input type="checkbox" checked={confirmedSelection} disabled={isUpdating}
                                    onChange={(event) => setConfirmedSelection(event.target.checked)} />
                                  <span>I reviewed the prescription and confirmed the selected medicine with the patient.</span>
                                </label>
                              </div>
                            )}
                            {stockUnavailable && (
                              <div className="pharma-stock-unavailable">
                                <p role="status">{stockUnavailable}</p>
                                <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => {
                                  onCheckAvailability(selectedRequest)
                                  setSelectedRequestId(null)
                                }}><PackageCheck size={15} aria-hidden="true" /> Check Inventory</button>
                              </div>
                            )}
                            {selectionError && <p className="patient-alert" role="alert">{selectionError}</p>}
                          </div>
                        </MedicineStocksPanel>
                      )}
                      {selectedRequest.patientRequestId ? selectedRequest.receivedAt && (
                        <section><h3>Completion</h3><dl><div><dt>Completed On</dt><dd>{new Date(selectedRequest.receivedAt).toLocaleString('en-PH')}</dd></div></dl></section>
                      ) : !reviewingSupply && (
                        <section>
                          <h3>Dispatch & Receipt</h3>
                          <dl>{[['Dispatched By', selectedRequest.dispatchedBy], ['Dispatch Date', selectedRequest.dispatchedAt ? new Date(selectedRequest.dispatchedAt).toLocaleString('en-PH') : null], ['Received By', selectedRequest.receivedBy], ['Receipt Date', selectedRequest.receivedAt ? new Date(selectedRequest.receivedAt).toLocaleString('en-PH') : null]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}</dl>
                        </section>
                      )}
                      <SupplyReceiptHistory requestId={selectedRequest.backendId} records={selectedRequest.receipts} />
                      {selectedRequest.openDiscrepancy && (
                        <section className="pharma-receipt-resolution">
                          <h3>Resolve Delivery Discrepancy</h3>
                          <label>Resolution notes
                            <textarea required rows={3} maxLength={1000} placeholder="Describe what was corrected" value={receiptReviewNotes}
                              disabled={isUpdating} onChange={(event) => setReceiptReviewNotes(event.target.value)} />
                          </label>
                          {availabilityMessage && <p className="patient-alert" role="alert">{availabilityMessage}</p>}
                        </section>
                      )}
                    </div>
                  </div>
                </div>
                <footer className="mc-modal-actions">
                  <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => setSelectedRequestId(null)}><X size={15} />Close</button>
                  {reviewingSupply && <>
                    <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating}
                      onClick={() => openDeclineForm(selectedRequest)}>Decline</button>
                    <button className="mc-modal-button mc-modal-primary" type="button" disabled={isUpdating || !dispatchLot} onClick={dispatchSupply}>
                      <Truck size={15} aria-hidden="true" />{isUpdating ? 'Dispatching…' : 'Confirm Dispatch'}
                    </button>
                  </>}
                  {selectedRequest.openDiscrepancy && (
                    <button className="mc-modal-button mc-modal-primary" type="button" disabled={isUpdating || !receiptReviewNotes.trim()} onClick={resolveDiscrepancy}>
                      {isUpdating ? 'Saving…' : 'Resolve & Reopen Receipt'}
                    </button>
                  )}
                  {canSelectStock && <button className="mc-modal-button mc-modal-primary" type="button" onClick={acceptPatientStock}
                    disabled={isUpdating || !confirmedSelection || !chosenLot}>
                    <CheckCircle2 size={15} />{isUpdating ? 'Saving…' : changingSelection ? 'Save Stock Selection' : selectedRequest.manualReview ? 'Verify & Accept' : 'Accept Request'}
                  </button>}
                  {selectedRequest.rawStatus === 'approved' && (selectedRequest.selectedMedicine || selectedRequest.referralBatchId) && !changingSelection && (
                    <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setChangingSelection(true)}>
                      {selectedRequest.selectedMedicine ? 'Change Selected Stock' : 'Select Stock'}
                    </button>
                  )}
                  {selectedRequest.patientRequestId && selectedRequest.rawStatus === 'approved' && !selectedRequest.selectedMedicine && !selectedRequest.referralBatchId && (
                    <button
                      className="mc-modal-button mc-modal-secondary request-dispatch-button"
                      type="button"
                      onClick={() => {
                        onCheckAvailability(selectedRequest)
                        setSelectedRequestId(null)
                      }}
                    >
                      <PackageCheck size={14} />
                      Check Medicine Availability
                    </button>
                  )}
                  {acceptedBatchItems.length > 0 && !changingSelection && (
                    <button className="mc-modal-button mc-modal-primary" type="button" disabled={isUpdating}
                      onClick={() => openBatchDispatch(selectedRequest, true)}>
                      <Truck size={15} aria-hidden="true" />Dispatch Accepted ({acceptedBatchItems.length})
                    </button>
                  )}
                  {!acceptedBatchItems.length && canComplete(selectedRequest) && !changingSelection && (
                    <button className="mc-modal-button mc-modal-primary" type="button"
                      disabled={isUpdating}
                      onClick={() => { setSelectedRequestId(null); openCompletionForm(selectedRequest) }}>
                      <Truck size={15} aria-hidden="true" />{selectedRequest.selectedMedicine ? 'Dispatch Medicine' : 'Complete Medicine'}
                    </button>
                  )}
                </footer>
              </section>
            </div>
          )}

          {declineRequest && (
            <div className="patient-modal-backdrop" role="presentation">
              <section className="mc-modal patient-modal pharma-decline-modal" role="dialog" aria-modal="true" aria-labelledby="pharma-close-request-title">
                <header className="mc-modal-header">
                  <div>
                    <h2 id="pharma-close-request-title">{declineAction.reason ? declineLabel : 'Decline Medicine Request'}</h2>
                    <p>{referralReference(declineRequest)} · {declineRequest.medicine}</p>
                  </div>
                  <button className="mc-modal-close" type="button" aria-label="Close confirmation" disabled={isUpdating} onClick={() => setDeclineAction(null)}><X size={18} /></button>
                </header>
                <form className="mc-modal-form" onSubmit={decline}>
                  <div className="mc-modal-fields patient-form pharma-decline-fields">
                    {!declineAction.reason ? (
                      <label><span>Reason</span><input type="text" value="Out of stock" readOnly /></label>
                    ) : declineAction.reason === 'cancelled'
                      ? <p>Use this for a duplicate referral or a request the patient withdrew.</p>
                      : <p>This closes the referral for this medicine because suitable stock is unavailable.</p>}
                    <label>
                      <span>Notes for the BHC (optional)</span>
                      <textarea rows={4} maxLength={1000} value={declineNotes} onChange={(event) => setDeclineNotes(event.target.value)} />
                    </label>
                    {declineError && <p className="patient-alert" role="alert">{declineError}</p>}
                    {!canDecline(declineRequest) && <p className="patient-alert" role="status">This request is now {declineRequest.status}.</p>}
                  </div>
                  <footer className="mc-modal-actions patient-form-actions">
                    <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => setDeclineAction(null)}>Back</button>
                    <button className="mc-modal-button mc-modal-danger" type="submit" disabled={isUpdating || !canDecline(declineRequest)}>{isUpdating ? 'Saving…' : declineLabel}</button>
                  </footer>
                </form>
              </section>
            </div>
          )}

          {batchDispatch && (
            <div className="patient-modal-backdrop" role="presentation">
              <section className="mc-modal patient-modal pharma-decline-modal pharma-complete-modal" role="dialog" aria-modal="true"
                aria-labelledby="pharma-batch-dispatch-title">
                <header className="mc-modal-header">
                  <div>
                    <h2 id="pharma-batch-dispatch-title">Dispatch Accepted Medicines</h2>
                    <p>{medicineReferralBatchCode(batchDispatch.id)} · {batchDispatch.items[0]?.patientName}</p>
                  </div>
                  <button className="mc-modal-close" type="button" aria-label="Close batch dispatch" disabled={isUpdating} onClick={closeBatchDispatch}><X size={18} /></button>
                </header>
                <form className="mc-modal-form" onSubmit={handleBatchDispatchSubmit}>
                  <div className="mc-modal-fields patient-form pharma-decline-fields">
                    <p>Confirm that you handed these accepted medicines to the patient.</p>
                    <ul className="pharma-batch-dispatch-items" aria-label="Medicines to dispatch">
                      {batchDispatch.items.map((item) => (
                        <li key={item.id}>
                          <span>
                            <strong>{item.medicine}</strong>
                            <small>{item.selectedMedicine ? medicineLotLabel(item.selectedMedicine) : 'Select stock for this medicine'}</small>
                          </span>
                          <span>{item.quantity} {item.quantity === 1 ? 'unit' : 'units'}</span>
                        </li>
                      ))}
                    </ul>
                    {availabilityMessage && <p className="patient-alert" role="alert">{availabilityMessage}</p>}
                    {batchChanged && <p className="patient-alert" role="status">The accepted medicines or selected stock changed. Return to the referral and reopen dispatch.</p>}
                    {!batchChanged && batchStockIssue && <p className="patient-alert" role="status">
                      {batchStockIssue.selectedMedicine
                        ? `The selected lot for ${batchStockIssue.medicine} cannot cover the full batch quantity.`
                        : `Choose a stock lot for ${batchStockIssue.medicine} before dispatching the batch.`}
                    </p>}
                  </div>
                  <footer className="mc-modal-actions patient-form-actions">
                    <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={closeBatchDispatch}>Cancel</button>
                    {!batchDispatch.reviewId && (
                      <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => {
                        openRequestReview(batchDispatch.items[0])
                        setBatchDispatch(null)
                      }}>View Details</button>
                    )}
                    {!batchChanged && batchStockIssue && (
                      <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => {
                        setBatchDispatch(null)
                        openRequestReview(batchStockIssue)
                        setChangingSelection(true)
                      }}>Review Stock</button>
                    )}
                    <button className="mc-modal-button mc-modal-primary" type="submit" disabled={isUpdating || batchChanged || Boolean(batchStockIssue)}>
                      <Truck size={15} aria-hidden="true" />{isUpdating ? 'Dispatching…' : batchDispatch.items.length === 1 ? 'Dispatch 1 Medicine' : `Dispatch ${batchDispatch.items.length} Medicines`}
                    </button>
                  </footer>
                </form>
              </section>
            </div>
          )}

          {completionRequest && (
            <div className="patient-modal-backdrop" role="presentation">
              <section className="mc-modal patient-modal pharma-decline-modal pharma-complete-modal" role="dialog" aria-modal="true"
                aria-label={completionRequest.selectedMedicine ? 'Dispatch medicine to patient' : 'Complete patient medicine referral'}>
                <header className="mc-modal-header">
                  <div><h2>{completionRequest.selectedMedicine ? 'Dispatch Medicine to Patient' : 'Complete Patient Medicine Referral'}</h2>
                    <p>{completionRequest.id} · {completionRequest.medicine}</p></div>
                  <button className="mc-modal-close" type="button" aria-label="Close completion form" disabled={isUpdating} onClick={() => setCompletionRequestId(null)}><X size={18} /></button>
                </header>
                <form className="mc-modal-form" onSubmit={handleCompletionSubmit}>
                  <div className="mc-modal-fields patient-form pharma-decline-fields">
                    {completionRequest.selectedMedicine
                      ? <p>Confirm that you handed {completionRequest.quantity} unit(s) of <strong>{medicineLotLabel(completionRequest.selectedMedicine)}</strong> to {completionRequest.patientName}.</p>
                      : <p>Confirm that {completionRequest.bhc} received {completionRequest.quantity} unit(s) of {completionRequest.medicine} for {completionRequest.patientName}.</p>}
                    {availabilityMessage && <p className="patient-alert" role="alert">{availabilityMessage}</p>}
                    {!hasStockToComplete(completionRequest) && <p className="patient-alert" role="status">
                      {completionRequest.selectedMedicine ? 'The selected lot no longer has enough usable stock.' : 'A matching CHO pharmacy lot must have the full requested quantity.'}
                    </p>}
                  </div>
                  <footer className="mc-modal-actions patient-form-actions">
                    <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => setCompletionRequestId(null)}>Cancel</button>
                    <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isUpdating} onClick={() => {
                      openRequestReview(completionRequest)
                      setCompletionRequestId(null)
                    }}>View Details</button>
                    <button className="mc-modal-button mc-modal-primary" type="submit" disabled={isUpdating || !canComplete(completionRequest) || !hasStockToComplete(completionRequest)}>
                      <PackageCheck size={15} />{isUpdating ? 'Saving…' : completionRequest.selectedMedicine ? 'Dispatch' : 'Complete'}
                    </button>
                  </footer>
                </form>
              </section>
            </div>
          )}

        </>
      )}
    </div>
  )
}

export default CHOMedicineRequests
