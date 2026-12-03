import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import BHCFilterToolbar from './BHCFilterToolbar'
import BHCListHeader from './BHCListHeader'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, Eye, Filter, PackageCheck, PackageX, Pill } from 'lucide-react'
import { updateMedicineRequest } from '../../../services/medicines'
import { getApiErrorMessage } from '../../../services/apiErrors'
import MedicineRequestProgress from '../shared/MedicineRequestProgress'
import SupplyReceiptHistory from '../shared/SupplyReceiptHistory'
import BHCMedicineReceiptDialog from './BHCMedicineReceiptDialog'
import BHCRequestDetailsDialog from './BHCRequestDetailsDialog'
import './BHCMedicineRequests.css'

const requestTabs = [
  ['pending', 'Pending', ['requested', 'approved']],
  ['receipt', 'For Receipt', ['dispatched']],
  ['history', 'History', ['released', 'declined']],
]
const emptyFilters = { search: '', date: '', historyStatus: '' }
const formatDate = (date) => date ? new Date(date).toLocaleDateString('en-PH') : null
const formatDateTime = (date) => date ? new Date(date).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : 'Not recorded'

function BHCMedicineRequests({ requests, onRequestUpdated }) {
  const showSuccessToast = useSuccessToast()
  const [filters, setFilters] = useState(emptyFilters)
  const [selectedTab, setSelectedTab] = useState(null)
  const [selectedRequestId, setSelectedRequestId] = useState(null)
  const [receiptRequestId, setReceiptRequestId] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [updatingRequestId, setUpdatingRequestId] = useState(null)
  const selectedRequest = requests.find((request) => request.id === selectedRequestId)
  const receiptRequest = requests.find((request) => request.id === receiptRequestId)
  const displayedByTab = useMemo(() => Object.fromEntries(requestTabs.map(([tab, , statuses]) => [
    tab, requests.filter((request) => statuses.includes(request.rawStatus)),
  ])), [requests])
  const activeTab = selectedTab || (displayedByTab.receipt.length ? 'receipt' : 'pending')
  const historyStatus = activeTab === 'history' ? filters.historyStatus : ''
  const hasFilters = Boolean(filters.date || historyStatus)
  const requestCards = useRef(null)

  useEffect(() => {
    if (requestCards.current) requestCards.current.scrollTop = 0
  }, [activeTab, filters])

  const filteredRequests = useMemo(() => {
    const searchText = filters.search.trim().toLowerCase()
    return displayedByTab[activeTab].filter((request) =>
      (!historyStatus || request.rawStatus === historyStatus) &&
      (!filters.date || request.dateRequested === filters.date) &&
      [request.medicineName, request.id, request.requestedFrom, request.pickUpBy]
        .some((value) => String(value || '').toLowerCase().includes(searchText)),
    )
  }, [activeTab, displayedByTab, filters, historyStatus])

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  const handleStatusUpdate = async (request, status) => {
    if (updatingRequestId !== null) return
    setUpdatingRequestId(request.id)
    try {
      const updatedRequest = await updateMedicineRequest(request.backendId, { status })
      onRequestUpdated(updatedRequest.bhc)
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to update supply request status.'))
    } finally {
      setUpdatingRequestId(null)
    }
  }

  const handleReceiptSaved = (updatedRequest, isReport) => {
    onRequestUpdated(updatedRequest)
    setReceiptRequestId(null)
    setErrorMessage('')
    showSuccessToast(isReport ? `${updatedRequest.id} was sent to Pharmacy for review.` : `Receipt confirmed for ${updatedRequest.id}. The stock was added to BHC inventory.`)
  }

  return (
    <>
      <div className="bhc-page-heading">
        <div>
          <span>Medicine</span>
          <h1>Medicine Requests</h1>
          <p>Track stock replenishment requests from approval through receipt at the BHC.</p>
        </div>
      </div>
      <section className="bhc-referral-page bhc-medicine-request-page">
        <div className="bhc-list-tabs bhc-request-category-tabs" role="group" aria-label="Supply request categories">
          {requestTabs.map(([tab, label]) => (
            <button key={tab} type="button" aria-pressed={activeTab === tab} aria-controls="bhc-supply-requests" onClick={() => setSelectedTab(tab)}>
              {label} <span>{displayedByTab[tab].length}</span>
            </button>
          ))}
        </div>
        <BHCFilterToolbar placeholder="Search supply requests..." value={filters.search} onSearch={(value) => updateFilter('search', value)}
          active={hasFilters}>
          <label>
            <span>Date Requested</span>
            <div>
              <CalendarDays size={15} aria-hidden="true" />
              <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
            </div>
          </label>
          {activeTab === 'history' && (
            <label>
              <span>Status</span>
              <select value={historyStatus} onChange={(event) => updateFilter('historyStatus', event.target.value)}>
                <option value="">All statuses</option>
                <option value="released">Delivered</option>
                <option value="declined">Declined / Cancelled</option>
              </select>
            </label>
          )}
          <button className="filter-button" type="button" onClick={() => setFilters(emptyFilters)}>
            <Filter size={15} aria-hidden="true" />
            Reset Filters
          </button>
        </BHCFilterToolbar>
        <div id="bhc-supply-requests" ref={requestCards} className="bhc-scroll-cards" role="region" aria-label="BHC supply request results" tabIndex={0}>
          {errorMessage && (
            <article className="bhc-referral-empty" role="alert">
              <AlertTriangle size={18} aria-hidden="true" />
              <div><h2>Update failed</h2><p>{errorMessage}</p></div>
            </article>
          )}
          {filteredRequests.length > 0 ? (
            <div className="bhc-card-table bhc-medicine-request-results" role="table" aria-label="BHC supply requests">
              <BHCListHeader columns={['Medicine', 'Request Code', 'Status', 'Actions']} />
              {filteredRequests.map((request) => (
                <article className="track-chart-summary medicine-request-card" data-status={request.openDiscrepancy ? 'needs-review' : request.rawStatus} key={request.id} role="row">
                  <div className="bhc-list-identity" role="cell">
                    <div className="track-chart-avatar" aria-hidden="true"><Pill size={22} /></div>
                    <div className="track-chart-identity">
                      <h2>{request.medicineName}</h2>
                      <div className="track-chart-demographics">
                        <span><PackageCheck aria-hidden="true" />{request.quantity} {request.quantity === 1 ? 'unit' : 'units'} from {request.requestedFrom}</span>
                        {request.dateRequested && <span><CalendarDays aria-hidden="true" /><time dateTime={request.dateRequested}>{formatDate(request.dateRequested)}</time></span>}
                      </div>
                    </div>
                  </div>
                  <div className="bhc-list-reference" role="cell">{request.id}</div>
                  <div className="bhc-list-status" role="cell">
                    <StatusBadge status={request.rawStatus}>{request.status || 'Pending'}</StatusBadge>
                    {request.declineReason && <small className="bhc-request-decline-reason">{request.declineReason}</small>}
                  </div>
                  <div className="bhc-list-actions" role="cell">
                    {request.rawStatus === 'dispatched' && !request.openDiscrepancy ? (
                      <button className="chart-action bhc-request-receive" type="button" aria-haspopup="dialog" onClick={() => {
                        setSelectedTab(activeTab)
                        setReceiptRequestId(request.id)
                      }}>
                        <PackageCheck size={14} aria-hidden="true" />Confirm Receipt
                      </button>
                    ) : (
                      <button className="chart-action" type="button" aria-haspopup="dialog" onClick={() => setSelectedRequestId(request.id)}>
                        <Eye size={14} aria-hidden="true" />View Details
                      </button>
                    )}
                    {request.rawStatus === 'requested' && (
                      <button className="chart-action secondary-action-button" type="button" disabled={updatingRequestId !== null} onClick={() => handleStatusUpdate(request, 'declined')}>
                        <PackageX size={14} aria-hidden="true" />Cancel
                      </button>
                    )}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <article className="bhc-referral-empty">
              <AlertTriangle size={18} aria-hidden="true" />
              <div><h2>{filters.search || hasFilters ? 'No matching supply requests' : ({ pending: 'No pending requests', receipt: 'No deliveries for receipt', history: 'No request history' })[activeTab]}</h2></div>
            </article>
          )}
        </div>
      </section>

      {receiptRequest && <BHCMedicineReceiptDialog key={receiptRequest.id} request={receiptRequest} onSaved={handleReceiptSaved} onClose={() => setReceiptRequestId(null)} />}
      {selectedRequest && (
        <BHCRequestDetailsDialog title="Supply Request Details" context="Medicine Supply" requestCode={selectedRequest.id}
          label="Supply request details" onClose={() => setSelectedRequestId(null)}>
          <div className="bhc-request-sheet-summary">
            <div><span>Request Reference</span><strong>{selectedRequest.id}</strong></div>
            <div><span>Status</span><StatusBadge status={selectedRequest.status} /></div>
          </div>
          <section><h3>Request Progress</h3><MedicineRequestProgress request={selectedRequest} /></section>
          <section><h3>Request Information</h3><dl>
            {[
              ['Requested From', selectedRequest.requestedFrom], ['Requested By', selectedRequest.pickUpBy],
              ['Address / Barangay', selectedRequest.address], ['Request Date', formatDate(selectedRequest.dateRequested)],
            ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div>)}
          </dl></section>
          <section><h3>Requested Medicine</h3><dl>
            <div><dt>Medicine Name</dt><dd>{selectedRequest.medicineName}</dd></div>
            <div><dt>Requested Quantity</dt><dd>{selectedRequest.quantity} unit(s)</dd></div>
            {selectedRequest.dispatchedAt && <>
              <div><dt>Batch</dt><dd>{selectedRequest.dispatchedMedicine?.batch || 'Not recorded'}</dd></div>
              <div><dt>Expiry</dt><dd>{selectedRequest.dispatchedMedicine?.expiry || 'Not recorded'}</dd></div>
            </>}
          </dl></section>
          <section><h3>Dispatch &amp; Receipt</h3><dl>
            <div><dt>Dispatch Date</dt><dd>{formatDateTime(selectedRequest.dispatchedAt)}</dd></div>
            <div><dt>Receipt Date</dt><dd>{formatDateTime(selectedRequest.receivedAt)}</dd></div>
            {selectedRequest.receivedBy && <div><dt>Received By</dt><dd>{selectedRequest.receivedBy}</dd></div>}
          </dl></section>
          <SupplyReceiptHistory requestId={selectedRequest.backendId} records={selectedRequest.receipts} />
        </BHCRequestDetailsDialog>
      )}
    </>
  )
}

export default BHCMedicineRequests
