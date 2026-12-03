import catalog from '../../../backend/core/data/medicine_catalog.json'
import api, { getShared } from '../api'
import { facilityBarangay } from './reportLocations'

export const patientMedicineTypes = [...new Set(catalog.flatMap((item) => item.reference_presentations.map(({ form }) => form)))].sort()

const localDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })
export const normalizeMedicineName = (name) => String(name || '').trim().toLowerCase()
export const hasNamedPatientMedicine = (name) => !['', 'prescription request', 'walk-in medicine request'].includes(normalizeMedicineName(name))
export const needsBhcStockReview = (request) => Boolean(request.backendId && hasNamedPatientMedicine(request.medicineName) &&
  (!request.pharmacyRequest || request.pharmacyRequest.rawStatus === 'declined'))
export const isMedicineLotExpired = (item) => Boolean(item?.expiry && item.expiry < localDate.format(new Date()))
export const hasUsableMedicineStock = (item) => item.stocks > 0 && !isMedicineLotExpired(item)
export const medicineFormulationLabel = (item) => [item.name, item.type, item.dosage].filter(Boolean).join(' · ')
export const medicineLotLabel = (item) => [medicineFormulationLabel(item), item.batch && `Batch ${item.batch}`, item.expiry && `Expires ${item.expiry}`].filter(Boolean).join(' · ')

const mapMedicineSelection = (medicine) => medicine ? {
  medicineId: medicine.id,
  name: medicine.name,
  type: medicine.medicine_type,
  dosage: medicine.dosage,
  batch: medicine.batch_number,
  expiry: medicine.expiry_date,
} : null

const formatDate = (value) => {
  if (!value) return ''
  return String(value).slice(0, 10)
}

export const patientReferralStage = (status) => status === 'dispatched' ? 'approved' : status

const isManualReferral = (request) => request?.medicine == null && Boolean(request?.reviewed_medicine?.name)

const referralClosureStatus = (request) => request?.status === 'declined'
  ? request.decline_reason === 'out_of_stock' ? 'Not Available' : 'Cancelled'
  : null

const titleStatus = (request, patientReferral = false) => {
  const normalized = request.status || 'requested'
  if (patientReferral) {
    const labels = { requested: isManualReferral(request) ? 'Pending Review' : 'Pending Acceptance', approved: 'Accepted', released: 'Completed' }
    return referralClosureStatus(request) || labels[patientReferralStage(normalized)] || normalized
  }
  const labels = {
    requested: 'Pending Approval',
    approved: 'Approved',
    dispatched: 'Dispatched',
    released: 'Delivered',
    declined: 'Declined',
  }

  return labels[normalized] || normalized
}

const declineDetails = (request) => ({
  declineReason: request.decline_reason === 'out_of_stock' ? 'Out of stock' : '',
  declineNotes: request.decline_notes || '',
})

const supplyReceiptDetails = (request) => {
  const receipts = (request.receipt_records || []).map((record) => ({
    id: record.id, quantity: record.actual_quantity, hasProof: record.has_proof,
    reason: record.reason, notes: record.notes, submittedBy: record.submitted_by, submittedAt: record.submitted_at,
    reviewNotes: record.review_notes, reviewedBy: record.reviewed_by, reviewedAt: record.reviewed_at,
  }))
  return {
    receipts,
    openDiscrepancy: receipts.find((record) => record.reason && !record.reviewedAt),
    dispatchedMedicine: mapMedicineSelection(request.medicine_detail),
  }
}

const titlePatientRequestStatus = (status) => {
  const labels = {
    walk_in: 'Walk In',
    requested: 'Requested',
    seen: 'Seen',
    available: 'Available',
    not_available: 'Not Available',
    not_available_at_bhc: 'Not Available at BHC',
    referred: 'Referred to CHO Pharmacy',
    ready_to_get: 'Ready to Get',
    received: 'Received',
  }

  return labels[status] || status || 'Requested'
}

const getBarangayFromFacility = (facility) => {
  const name = facility?.name || ''
  return name.replace(' Barangay Health Center', '').replace(' BHC', '').trim() || facility?.address || 'Lucena City'
}

const mapInventoryRecord = (record) => {
  const medicine = record.medicine_detail || {}

  return {
    id: `MED-${record.id}`,
    backendId: record.id,
    medicineId: record.medicine,
    facilityId: record.facility,
    facility: record.facility_detail?.name || '',
    facilityType: record.facility_detail?.facility_type || '',
    barangay: facilityBarangay(record.facility_detail),
    category: medicine.category || 'General',
    name: medicine.name || 'Unnamed medicine',
    type: medicine.medicine_type || 'Medicine',
    dosage: medicine.dosage || 'Not set',
    hasRecordedFormulation: Boolean(medicine.medicine_type?.trim() || medicine.dosage?.trim()),
    batch: medicine.batch_number || '',
    stocks: Number(record.quantity || 0),
    issued: formatDate(medicine.issued_date),
    expiry: formatDate(medicine.expiry_date),
  }
}

const mapBhcMedicineRequest = (request) => {
  const facility = request.source_facility_detail || {}
  const user = request.requested_by_detail || {}
  const name = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'BHC Staff'
  const receiptDetails = supplyReceiptDetails(request)

  return {
    id: `REQ-${request.id}`,
    backendId: request.id,
    medicineName: request.reviewed_medicine?.name || request.medicine_detail?.name || 'Medicine',
    category: request.medicine_detail?.category || '',
    type: request.reviewed_medicine?.type ?? request.medicine_detail?.medicine_type ?? '',
    dosage: request.reviewed_medicine?.dosage ?? request.medicine_detail?.dosage ?? '',
    medicineId: request.medicine,
    patientRequestId: request.patient_request,
    referralBatchId: request.referral_batch,
    patientName: request.patient_name || '',
    selectedMedicine: mapMedicineSelection(request.selected_medicine_detail),
    requestedFrom: request.patient_request ? 'City Health Office Pharmacy' : 'Lucena City Health Office',
    facility: facility.name || 'Barangay Health Center',
    barangay: facilityBarangay(facility),
    createdAt: request.created_at,
    dateRequested: formatDate(request.created_at),
    quantity: request.quantity,
    address: getBarangayFromFacility(facility),
    pickUpBy: name,
    requestedBy: name,
    status: receiptDetails.openDiscrepancy ? 'Needs Review' : titleStatus(request, Boolean(request.patient_request)),
    rawStatus: request.status,
    dispatchedAt: request.dispatched_at,
    receivedAt: request.received_at,
    dispatchedBy: [request.dispatched_by_detail?.first_name, request.dispatched_by_detail?.last_name].filter(Boolean).join(' ') || request.dispatched_by_detail?.username || '',
    receivedBy: [request.received_by_detail?.first_name, request.received_by_detail?.last_name].filter(Boolean).join(' ') || request.received_by_detail?.username || '',
    ...declineDetails(request),
    ...receiptDetails,
  }
}

const mapChoMedicineRequest = (request) => {
  const facility = request.source_facility_detail || {}
  const user = request.requested_by_detail || {}
  const requestedBy = [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'BHC Staff'

  return {
    id: `REQ-${request.id}`,
    backendId: request.id,
    bhc: facility.name || 'Barangay Health Center',
    facility: facility.name || '',
    barangay: facilityBarangay(facility),
    medicine: request.reviewed_medicine?.name || request.medicine_detail?.name || 'Medicine',
    category: request.medicine_detail?.category || '',
    type: request.reviewed_medicine?.type ?? request.medicine_detail?.medicine_type?.trim() ?? '',
    dosage: request.reviewed_medicine?.dosage ?? request.medicine_detail?.dosage?.trim() ?? '',
    quantity: request.quantity,
    requestedBy,
    date: formatDate(request.created_at),
    createdAt: request.created_at,
    status: titleStatus(request, Boolean(request.patient_request)),
    rawStatus: request.status,
    dispatchedAt: request.dispatched_at,
    receivedAt: request.received_at,
    dispatchedBy: [request.dispatched_by_detail?.first_name, request.dispatched_by_detail?.last_name].filter(Boolean).join(' ') || request.dispatched_by_detail?.username || '',
    receivedBy: [request.received_by_detail?.first_name, request.received_by_detail?.last_name].filter(Boolean).join(' ') || request.received_by_detail?.username || '',
    medicineId: request.medicine,
    patientRequestId: request.patient_request,
    referralBatchId: request.referral_batch,
    patientName: request.patient_name || '',
    availableStock: request.available_stock,
    dispatchLot: request.dispatch_lot ? {
      inventoryId: request.dispatch_lot.inventory_id,
      quantity: request.dispatch_lot.quantity,
      expiry: formatDate(request.dispatch_lot.expiry_date),
      batch: request.dispatch_lot.batch_number,
    } : null,
    selectedMedicine: mapMedicineSelection(request.selected_medicine_detail),
    patientMedicine: request.patient_medicine,
    reviewedMedicine: request.reviewed_medicine,
    manualReview: isManualReferral(request),
    hasPrescription: Boolean(request.has_prescription),
    ...declineDetails(request),
    ...supplyReceiptDetails(request),
  }
}

export const fetchMedicineInventory = async (citywide = false) => {
  const response = await getShared('medicine-inventory/', { params: citywide ? { scope: 'citywide' } : {} })
  return response.data.map(mapInventoryRecord).sort(compareMedicineInventory)
}

export const fetchPharmacyCatalog = async () => {
  const response = await getShared('medicines/pharmacy-catalog/')
  return response.data.map((medicine) => ({
    medicineId: medicine.id,
    name: medicine.name,
    type: medicine.medicine_type || '',
    dosage: medicine.dosage || '',
  }))
}

export const saveMedicineInventory = async (medicine) => {
  const payload = {
    formulation_verified: medicine.formulationVerified === true,
    medicine_name: medicine.name,
    category: medicine.category,
    medicine_type: medicine.type,
    dosage: medicine.dosage,
    batch_number: medicine.batch || '',
    quantity: Number(medicine.stocks || 0),
    issued_date: medicine.issued || null,
    expiry_date: medicine.expiry || null,
  }

  const response = medicine.backendId
    ? await api.patch(`medicine-inventory/${medicine.backendId}/`, payload)
    : await api.post('medicine-inventory/', payload)

  return mapInventoryRecord(response.data)
}

export const fetchMedicineLotChecks = async (inventoryId, signal) => {
  const response = await api.get(`medicine-inventory/${inventoryId}/lot-checks/`, { signal })
  return response.data
}

export const recordMedicineLotCheck = async (lot, changes) => {
  const response = await api.post(`medicine-inventory/${lot.backendId}/lot-checks/`, {
    ...changes, expected_medicine: lot.medicineId, expected_quantity: lot.stocks,
  })
  return { inventory: mapInventoryRecord(response.data.inventory), check: response.data.check }
}

export const fetchMedicineRequestsForBhc = async () => {
  const response = await getShared('medicine-requests/')
  return response.data.map(mapBhcMedicineRequest)
}

export const fetchMedicineRequestsForCho = async () => {
  const response = await getShared('medicine-requests/')
  return response.data.map(mapChoMedicineRequest)
}

export const createMedicineRequest = async ({ medicineName, quantity, medicineId }) => {
  const payload = {
    quantity: Number(quantity || 1),
  }

  if (medicineId) {
    payload.medicine = medicineId
  } else {
    payload.medicine_name = medicineName
  }

  const response = await api.post('medicine-requests/', payload)
  return mapBhcMedicineRequest(response.data)
}

export const updateMedicineRequest = async (requestId, updates) => {
  const response = await api.patch(`medicine-requests/${requestId}/`, updates)
  return {
    bhc: mapBhcMedicineRequest(response.data),
    cho: mapChoMedicineRequest(response.data),
  }
}

export const recordMedicineSupplyReceipt = async (requestId, { quantity, proof, reason, notes }) => {
  const body = new FormData()
  body.append('actual_quantity', quantity)
  if (proof) body.append('proof', proof)
  if (reason) {
    body.append('discrepancy_reason', reason)
    body.append('notes', notes)
  }
  const response = await api.post(`medicine-requests/${requestId}/receipt/`, body)
  return mapBhcMedicineRequest(response.data)
}

export const reviewMedicineSupplyReceipt = async (requestId, receiptId, notes) => {
  const response = await api.post(`medicine-requests/${requestId}/receipt-records/${receiptId}/review/`, { review_notes: notes })
  return mapChoMedicineRequest(response.data)
}

export const downloadMedicineSupplyProof = async (requestId, receiptId) => {
  const response = await api.get(`medicine-requests/${requestId}/receipt-records/${receiptId}/proof/`, { responseType: 'blob' })
  const url = URL.createObjectURL(response.data)
  const link = document.createElement('a')
  link.href = url
  const extensions = { 'application/pdf': '.pdf', 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp' }
  link.download = `REQ-${requestId}-receipt-${receiptId}${extensions[response.data.type] || ''}`
  link.hidden = true
  document.body.append(link)
  try { link.click() } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
}

export const dispatchMedicineReferralBatch = async (batchId, items) => {
  const response = await api.post(`medicine-requests/referral-batches/${batchId}/dispatch/`, {
    items: items.map((item) => ({ request_id: item.backendId, medicine_id: item.selectedMedicine.medicineId })),
  })
  return response.data.map(mapChoMedicineRequest)
}

export const createMedicineRequestBatch = async (items) => {
  const response = await api.post('medicine-requests/batch/', {
    items: items.map(({ medicineId, quantity }) => ({ medicine: medicineId, quantity: Number(quantity) })),
  })
  return response.data.map(mapBhcMedicineRequest)
}

const mapPatientMedicineDistribution = (distribution) => ({
  id: `PMD-${distribution.id}`,
  backendId: distribution.id,
  patientId: distribution.patient,
  patientName: distribution.patient_name || 'Patient',
  barangay: distribution.patient_barangay || '',
  medicineId: distribution.medicine,
  medicineName: distribution.medicine_detail?.name || 'Medicine',
  dosage: distribution.medicine_detail?.dosage || '',
  type: distribution.medicine_detail?.medicine_type || '',
  facility: distribution.facility_detail?.name || '',
  quantity: Number(distribution.quantity || 0),
  instructions: distribution.instructions || '',
  notes: distribution.notes || '',
  distributedBy: [
    distribution.distributed_by_detail?.first_name,
    distribution.distributed_by_detail?.last_name,
  ].filter(Boolean).join(' ') || distribution.distributed_by_detail?.username || 'BHC Staff',
  distributedAt: formatDate(distribution.distributed_at),
  distributedAtTimestamp: distribution.distributed_at,
})

export const fetchPatientMedicineDistributions = async () => {
  const response = await api.get('patient-medicine-distributions/')
  return response.data.map(mapPatientMedicineDistribution)
}

const patientMedicineCartPayload = ({ patientId, requestId, items, notes }) => ({
  patient: patientId,
  ...(requestId ? { request: requestId } : {}),
  items: items.map(({ medicineId, quantity }) => ({ medicine: medicineId, quantity: Number(quantity) })),
  notes: notes || '',
})

export const releasePatientMedicineCart = async (cart) => {
  const response = await api.post('patient-medicine-distributions/batch/', {
    ...patientMedicineCartPayload(cart),
    instructions: cart.instructions || '',
  })
  return response.data.map(mapPatientMedicineDistribution)
}

const mapPatientMedicineRequest = (request) => ({
  id: `PMR-${request.id}`,
  backendId: request.id,
  batchId: request.batch,
  batchCreatedAt: request.batch_created_at,
  patientId: request.patient,
  patientName: request.patient_name || 'Patient',
  barangay: request.patient_barangay || '',
  facility: request.bhc_facility_detail?.name || 'Barangay Health Center',
  medicineName: request.medicine_name || 'Prescription request',
  type: request.medicine_type || '',
  dosage: request.dosage || '',
  quantity: Number(request.quantity || 0),
  notes: request.notes || '',
  prescriptionUrl: request.prescription_url || request.prescription || '',
  isWalkIn: request.requested_by_detail?.role === 'bhc' || request.status === 'walk_in'
    || normalizeMedicineName(request.medicine_name) === 'walk-in medicine request',
  status: request.pharmacy_request?.status === 'requested' && isManualReferral(request.pharmacy_request)
    ? 'Pending Review'
    : (request.status === 'not_available' && referralClosureStatus(request.pharmacy_request)) || titlePatientRequestStatus(request.status),
  rawStatus: request.status || 'requested',
  createdAt: request.created_at,
  updatedAt: request.updated_at,
  acceptedBhcMedicine: mapMedicineSelection(request.accepted_bhc_medicine_detail),
  acceptedBhcQuantity: request.accepted_bhc_quantity,
  pharmacyRequest: request.pharmacy_request ? {
    id: `REQ-${request.pharmacy_request.id}`,
    backendId: request.pharmacy_request.id,
    patientRequestId: request.id,
    referralBatchId: request.pharmacy_request.referral_batch,
    createdAt: request.pharmacy_request.created_at,
    receivedAt: request.pharmacy_request.received_at,
    medicineId: request.pharmacy_request.medicine,
    quantity: request.pharmacy_request.quantity,
    status: titleStatus(request.pharmacy_request, true),
    rawStatus: request.pharmacy_request.status,
    manualReview: isManualReferral(request.pharmacy_request),
    reviewedMedicine: request.pharmacy_request.reviewed_medicine,
    dispensedMedicine: mapMedicineSelection(request.pharmacy_request.dispensed_medicine),
    ...declineDetails(request.pharmacy_request),
  } : null,
})

export const patientMedicineRequestCode = (request) => request.batchId ? `PMB-${request.batchId}` : request.id
export const medicineReferralBatchCode = (batchId) => batchId ? `MRB-${batchId}` : ''

export function groupPatientMedicineRequests(requests) {
  const groups = new Map()
  for (const request of requests) {
    const id = patientMedicineRequestCode(request)
    if (!groups.has(id)) groups.set(id, { id, createdAt: request.batchCreatedAt || request.createdAt, items: [] })
    groups.get(id).items.push(request)
  }
  for (const group of groups.values()) {
    group.items.sort((first, second) => first.backendId - second.backendId)
    const first = group.items[0]
    group.finished = group.items.every((item) => ['received', 'not_available'].includes(item.rawStatus))
    group.status = group.items.every((item) => item.status === first.status) ? first.status : group.finished ? 'Completed' : 'In progress'
    group.title = group.items.length === 1 ? first.medicineName : `${group.items.length} medicines`
  }
  return [...groups.values()].sort((first, second) => new Date(second.createdAt || 0) - new Date(first.createdAt || 0))
}

export const fetchPatientMedicineRequests = async () => {
  const response = await getShared('patient-medicine-requests/')
  return response.data.map(mapPatientMedicineRequest)
}

export const lookupPatientMedicineRequest = async (code, signal) => {
  const response = await api.get('patient-medicine-requests/lookup/', { params: { code }, signal })
  return response.data.map(mapPatientMedicineRequest)
}

export const fetchPatientPrescription = async (requestId, signal) => {
  const response = await api.get(`patient-medicine-requests/${requestId}/prescription/`, { responseType: 'blob', signal })
  return response.data
}

export const fetchReferredPatientPrescription = async (referralId, signal) => {
  const response = await api.get(`medicine-requests/${referralId}/patient-prescription/`, { responseType: 'blob', signal })
  return response.data
}

export const acceptBhcPatientMedicineStock = async (requestId, inventoryId, quantity) => {
  const response = await api.post(`patient-medicine-requests/${requestId}/accept-stock/`, { inventory_selection: inventoryId, quantity })
  return mapPatientMedicineRequest(response.data)
}

export const referPatientMedicineCart = async (cart) => {
  const response = await api.post('medicine-requests/refer-patient-cart/', patientMedicineCartPayload(cart))
  return response.data.map(mapPatientMedicineRequest)
}

export const referUnavailablePatientMedicines = async (items) => {
  const response = await api.post('patient-medicine-requests/refer-unavailable/', {
    request_ids: items.map((item) => item.request_id), reviewed_items: items,
  })
  return response.data.map(mapPatientMedicineRequest)
}

export const referWalkInForReview = async (values) => {
  const payload = new FormData()
  payload.append('patient', values.patientId)
  payload.append('submission_id', values.submissionId)
  payload.append('prescription', values.prescription)
  payload.append('items', JSON.stringify(values.items))
  const response = await api.post('medicine-requests/refer-for-review/', payload)
  return response.data.map(mapPatientMedicineRequest)
}

export const createPatientMedicineRequest = async ({ patientId, notes, prescription, medicineName }) => {
  if (!prescription) {
    const response = await api.post('patient-medicine-requests/', {
      patient: patientId,
      ...(medicineName ? { medicine_name: medicineName } : {}),
      notes: notes || '',
    })
    return mapPatientMedicineRequest(response.data)
  }

  const payload = new FormData()
  if (patientId) payload.append('patient', patientId)
  if (medicineName) payload.append('medicine_name', medicineName)
  payload.append('notes', notes || '')
  payload.append('prescription', prescription)

  const response = await api.post('patient-medicine-requests/', payload)
  return mapPatientMedicineRequest(response.data)
}

export const createPatientMedicineRequestCart = async ({ items, notes, prescription }) => {
  const payload = new FormData()
  payload.append('items', JSON.stringify(items.map((item) => ({
    medicine_name: item.medicineName, medicine_type: item.type, dosage: item.dosage.trim(), quantity: Number(item.quantity),
  }))))
  payload.append('notes', notes || '')
  if (prescription) payload.append('prescription', prescription)
  const response = await api.post('patient-medicine-requests/batch/', payload)
  return response.data.map(mapPatientMedicineRequest)
}

export const updatePatientMedicineRequest = async (requestId, updates) => {
  const response = await api.patch(`patient-medicine-requests/${requestId}/`, updates)
  return mapPatientMedicineRequest(response.data)
}

const catalogCategories = [...new Set(catalog.map((item) => item.category))]
export const compareMedicineInventory = (a, b) => {
  const rank = (category) => { const i = catalogCategories.indexOf(category === 'Supportive / Other Therapy' ? 'Supportive/Other Therapy' : category); return i < 0 ? 99 : i }
  return rank(a.category) - rank(b.category) || a.name.localeCompare(b.name) || a.dosage.localeCompare(b.dosage)
}
