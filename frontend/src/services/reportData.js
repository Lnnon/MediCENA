import { reportDate } from './csvExport.js'
import { barangayKey, reportBarangay } from './reportLocations.js'

const cols = (...items) => items.map(([key, label]) => ({ key, label }))
const areaColumn = ['barangay', 'Barangay']
const analyticsSourceLabel = (report, isTest) => isTest ? 'TEST — Synthetic data'
  : report?.is_internal_validation || report?.provenance?.includes('internal validation')
    ? 'Generated history — Verified for internal validation' : 'Recorded GIS reports'
const requestColumns = cols(['reference', 'Request Reference'], ['requestType', 'Request Type'], areaColumn,
  ['facility', 'Requesting Facility'], ['patient', 'Patient'], ['medicine', 'Medicine'], ['category', 'Medicine Category'],
  ['dosage', 'Strength'], ['form', 'Dosage Form'], ['quantity', 'Requested Quantity'], ['status', 'Status'],
  ['requestedBy', 'Requested By'], ['date', 'Requested At (Asia/Manila)'])

const reportDefinitions = [
  { id: 'summary', title: 'Monitoring Summary', label: 'Summary', category: 'Monitoring', description: 'Recorded totals by service category and barangay.',
    columns: cols(['metricCategory', 'Metric Category'], areaColumn, ['metric', 'Metric'], ['value', 'Recorded Total'], ['dataStatus', 'Data Status']) },
  { id: 'referrals', title: 'Patient Referrals', label: 'Referrals', category: 'Clinical', description: 'Referral history, facilities, doctor assignments, and status.', sources: ['referrals'],
    columns: cols(['reference', 'Referral Reference'], ['patient', 'Patient'], areaColumn, ['specialty', 'Specialty'],
      ['source', 'Referring Facility'], ['destination', 'Receiving Facility'], ['doctor', 'Assigned Doctor'], ['status', 'Status'], ['date', 'Created At (Asia/Manila)']) },
  { id: 'medicineRequests', title: 'Medicine Requests', label: 'Medicine Requests', category: 'Medicine', description: 'Supply requests and patient pharmacy referrals, identified separately.', sources: ['medicineRequests'], columns: requestColumns },
  { id: 'inventory', title: 'Medicine Inventory', label: 'Inventory', category: 'Medicine', description: 'Current stock records, formulations, batches, and expiry dates.', sources: ['inventory'],
    columns: cols(['reference', 'Inventory Reference'], areaColumn, ['facility', 'Facility'], ['category', 'Medicine Category'], ['medicine', 'Medicine'],
      ['dosage', 'Strength'], ['form', 'Dosage Form'], ['batch', 'Batch Number'], ['quantity', 'Stock Quantity'], ['issued', 'Issued Date'], ['expiry', 'Expiry Date']) },
  { id: 'distributions', title: 'Medicine Supply Distribution', label: 'Distribution', category: 'Medicine', description: 'Dispatched supplies and confirmed BHC receipts. Patient pharmacy referrals are excluded.', sources: ['medicineRequests'],
    columns: cols(['reference', 'Request Reference'], areaColumn, ['facility', 'Receiving BHC'], ['medicine', 'Medicine'], ['dosage', 'Strength'],
      ['form', 'Dosage Form'], ['quantity', 'Dispatched Quantity'], ['status', 'Status'], ['dispatched', 'Dispatched At (Asia/Manila)'],
      ['received', 'Received At (Asia/Manila)'], ['dispatchedBy', 'Dispatched By'], ['receivedBy', 'Received By']) },
  { id: 'patientDistributions', title: 'Patient Medicine Distribution', label: 'Patient Distribution', category: 'Medicine', description: 'Recorded dispensing to patients, including formulation and release details.', sources: ['patientDistributions'],
    columns: cols(['reference', 'Distribution Reference'], ['patient', 'Patient'], areaColumn, ['facility', 'Dispensing Facility'], ['medicine', 'Medicine'],
      ['dosage', 'Strength'], ['form', 'Dosage Form'], ['quantity', 'Dispensed Quantity'], ['instructions', 'Instructions'], ['notes', 'Notes'],
      ['distributedBy', 'Dispensed By'], ['date', 'Dispensed At (Asia/Manila)']) },
  { id: 'diseaseCases', title: 'Recorded Disease Cases by Area', label: 'Disease Cases', category: 'Monitoring', description: 'Stored GIS case totals by barangay and purok. These are reported cases, not unique patients.', sources: ['diseaseCases'],
    columns: cols(areaColumn, ['purok', 'Purok'], ['cases', 'Recorded Cases'], ['period', 'Reporting Scope']) },
  { id: 'outbreaks', title: 'Disease Surveillance Signals', label: 'Outbreak Analytics', category: 'Monitoring', description: 'Recorded disease signals and CHO review status. A signal is not a confirmed outbreak.', sources: ['surveillance'],
    columns: cols(['reference', 'Signal Reference'], ['disease', 'Disease'], areaColumn, ['period', 'Reporting Month'], ['cases', 'Reported Cases'],
      ['baseline', 'Historical Baseline'], ['change', 'Change (%)'], ['status', 'CHO Review Status'], ['detected', 'Detected At (Asia/Manila)']) },
]

export const reportSourceLabels = {
  patients: 'patient records', referrals: 'referral records', medicineRequests: 'medicine requests', inventory: 'medicine inventory',
  patientDistributions: 'patient dispensing records', diseaseCases: 'GIS case records', surveillance: 'disease surveillance',
}

export function reportCapabilities(role) {
  return { clinical: ['cho', 'bhc', 'opd', 'doctor'].includes(role), pharmacy: ['cho', 'bhc', 'pharmacist'].includes(role), monitoring: ['cho', 'bhc'].includes(role) }
}

export function availableReports(role) {
  const { clinical, pharmacy, monitoring } = reportCapabilities(role)
  return reportDefinitions.filter(({ id }) => id === 'summary' || (id === 'referrals' && clinical)
    || (['medicineRequests', 'inventory', 'distributions'].includes(id) && pharmacy)
    || (['patientDistributions', 'diseaseCases', 'outbreaks'].includes(id) && monitoring))
}

const numberOrBlank = (value) => value == null || value === '' || !Number.isFinite(Number(value)) ? '' : Number(value)
const labelStatus = (value) => String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())
const requestArea = (item) => reportBarangay(item.barangay ?? item.address)
const requestRows = (items) => items.map((item) => ({
  reference: item.id, requestType: item.patientRequestId ? 'Patient Pharmacy Referral' : 'BHC Supply Request',
  barangay: requestArea(item), facility: item.facility || item.bhc || '', patient: item.patientName || '',
  medicine: item.medicine || item.medicineName, category: item.category || '', dosage: item.dosage || '', form: item.type || '',
  quantity: numberOrBlank(item.quantity), status: item.status || labelStatus(item.rawStatus), requestedBy: item.requestedBy || item.pickUpBy || '',
  date: reportDate(item.createdAt || item.date || item.dateRequested),
}))

export function buildReportRows(data) {
  return {
    referrals: data.referrals.map((item) => ({ reference: item.code, patient: item.patient, barangay: reportBarangay(item.barangay), specialty: item.specialty,
      source: item.referredFrom, destination: item.referredTo, doctor: item.assignedDoctor, status: labelStatus(item.status), date: reportDate(item.date) })),
    medicineRequests: requestRows(data.medicineRequests),
    inventory: data.inventory.map((item) => ({ reference: item.id, barangay: reportBarangay(item.barangay), facility: item.facility,
      category: item.category, medicine: item.name, dosage: item.dosage, form: item.type, batch: item.batch, quantity: numberOrBlank(item.stocks), issued: reportDate(item.issued), expiry: reportDate(item.expiry) })),
    distributions: data.medicineRequests.filter((item) => !item.patientRequestId && ['dispatched', 'released'].includes(item.rawStatus)).map((item) => ({
      reference: item.id, barangay: requestArea(item), facility: item.facility || item.bhc || '', medicine: item.medicine || item.medicineName,
      dosage: item.dosage || '', form: item.type || '', quantity: numberOrBlank(item.quantity), status: item.status,
      dispatched: reportDate(item.dispatchedAt), received: reportDate(item.receivedAt), dispatchedBy: item.dispatchedBy || '', receivedBy: item.receivedBy || '',
    })),
    patientDistributions: data.patientDistributions.map((item) => ({ reference: item.id || (item.backendId ? `DIS-${item.backendId}` : ''),
      patient: item.patientName, barangay: reportBarangay(item.barangay), facility: item.facility, medicine: item.medicineName,
      dosage: item.dosage, form: item.type, quantity: numberOrBlank(item.quantity), instructions: item.instructions, notes: item.notes,
      distributedBy: item.distributedBy, date: reportDate(item.distributedAtTimestamp || item.distributedAt) })),
    diseaseCases: data.diseaseCases.map(({ properties = {} }) => ({ barangay: reportBarangay(properties.barangay), purok: properties.purok_name,
      cases: numberOrBlank(properties.cases), period: 'All stored GIS case records' })),
    outbreaks: (data.surveillance?.signals || []).map((item) => ({ reference: item.id == null ? '' : `SIG-${item.id}`, disease: item.disease,
      barangay: reportBarangay(item.barangay), period: reportDate(item.period), cases: numberOrBlank(item.evidence?.cases),
      baseline: numberOrBlank(item.evidence?.baseline), change: numberOrBlank(item.evidence?.change_percent), status: item.status_label || labelStatus(item.status), detected: reportDate(item.detected_at) })),
  }
}

export function buildSummary(data, role, failures = {}) {
  const { clinical, pharmacy, monitoring } = reportCapabilities(role)
  const metrics = [
    ...(clinical ? [{ metric: 'Registered Patients', category: 'Clinical', source: 'patients', rows: data.patients }, { metric: 'Patient Referrals', category: 'Clinical', source: 'referrals', rows: data.referrals }] : []),
    ...(pharmacy ? [{ metric: 'Medicine Requests', category: 'Medicine', source: 'medicineRequests', rows: data.medicineRequests.map((item) => ({ ...item, barangay: requestArea(item) })) },
      { metric: 'Inventory Entries', category: 'Medicine', source: 'inventory', rows: data.inventory }] : []),
    ...(monitoring ? [{ metric: 'Patient Dispensing Records', category: 'Medicine', source: 'patientDistributions', rows: data.patientDistributions },
      { metric: 'Recorded Disease Cases', category: 'Monitoring', source: 'diseaseCases', rows: data.diseaseCases.map(({ properties = {} }) => properties), sum: 'cases' },
      { metric: 'Disease Signals for Review', category: 'Monitoring', source: 'surveillance', rows: (data.surveillance?.signals || []).filter((item) => ['unusual', 'under_review'].includes(item.status)) }] : []),
  ]
  const areas = new Map()
  for (const metric of metrics) for (const row of metric.rows) {
    const key = barangayKey(row.barangay)
    if (!areas.has(key)) areas.set(key, reportBarangay(row.barangay))
  }
  if (!areas.size) areas.set('', '')
  const total = (metric, items) => metric.sum ? items.reduce((sum, row) => sum + (numberOrBlank(row[metric.sum]) || 0), 0) : items.length
  return {
    sources: [...new Set(metrics.map((metric) => metric.source))],
    cards: metrics.map((metric) => ({ label: metric.metric, category: metric.category, value: failures[metric.source] ? null : total(metric, metric.rows) })),
    rows: [...areas].flatMap(([key, name]) => metrics.map((metric) => ({ metricCategory: metric.category, barangay: name, metric: metric.metric,
      value: failures[metric.source] ? null : total(metric, metric.rows.filter((row) => barangayKey(row.barangay) === key)),
      dataStatus: failures[metric.source] ? 'Unavailable' : 'Recorded',
    }))),
  }
}

export function buildStockForecastReport(rows, forecastPeriod) {
  return {
    id: 'stock-forecast', title: 'Medicine Stock Forecasts', category: 'Medicine Planning',
    columns: cols(areaColumn, ['facility', 'Facility'], ['medicine', 'Medicine'], ['dosage', 'Strength'], ['form', 'Dosage Form'],
      ['stock', 'Usable Stock (units)'], ['usage', 'Average Daily Consumption (units)'], ['days', 'Estimated Days of Supply'],
      ['demand', 'Forecast Demand (units)'], ['period', 'Forecast Period'], ['restock', 'Suggested Restock (units)'],
      ['status', 'Stock Status'], ['review', 'Pharmacist Review'], ['asOf', 'Stock As Of (Asia/Manila)'], ['source', 'Data Source']),
    rows: rows.map((row) => ({ barangay: reportBarangay(row.barangay), facility: row.facility, medicine: row.medicine,
      dosage: row.dosage, form: row.medicine_type, stock: numberOrBlank(row.usable_stock), usage: numberOrBlank(row.average_daily_usage),
      days: numberOrBlank(row.days_of_supply), demand: numberOrBlank(row.forecast_total_units), period: forecastPeriod,
      restock: numberOrBlank(row.suggested_restock), status: row.stock_risk_label || labelStatus(row.stock_risk), review: row.review_label,
      asOf: reportDate(row.stock_as_of), source: row.is_internal_validation ? analyticsSourceLabel(row, false) : row.is_test ? 'TEST — Synthetic data' : 'Live records', isTest: Boolean(row.is_test),
    })),
  }
}

export function buildDiseaseBreakdownReport(report, isTest = false, byPurok = false) {
  const areaKey = byPurok ? 'purok' : 'barangay'
  const areaLabel = byPurok ? 'Purok' : 'Barangay'
  const rows = byPurok ? report?.disease_purok_breakdown : report?.disease_barangay_breakdown
  return {
    id: byPurok ? 'disease-purok-totals' : 'disease-barangay-totals', title: `Disease and ${areaLabel} Case Totals`, category: 'Monitoring',
    columns: cols(['disease', 'Disease'], [areaKey, areaLabel], ['cases', 'Recorded Cases'], ['latest', 'Latest Month Cases'],
      ['start', 'Reporting Start'], ['end', 'Reporting Cutoff'], ['source', 'Data Source']),
    rows: (rows || []).map((row) => ({ disease: row.disease, [areaKey]: byPurok ? row.purok_name : reportBarangay(row.barangay),
      cases: numberOrBlank(row.cases), latest: numberOrBlank(row.latest_cases), start: reportDate(report.start), end: reportDate(report.end),
      source: analyticsSourceLabel(report, isTest), isTest,
    })),
  }
}

export function buildMonthlyDiseaseReport(report, filters, disease) {
  const isTest = Boolean(report?.is_test || filters.test_dataset_id)
  const barangay = reportBarangay(report?.filters?.barangay || filters.barangay)
  const purokScoped = Boolean(filters.purok_fid)
  const purokName = filters.purok_name || report?.purok_breakdown?.find((row) => String(row.purok_fid) === String(filters.purok_fid))?.purok_name || 'Selected purok'
  const areaKey = purokScoped ? 'purok' : 'barangay'
  const areaLabel = purokScoped ? 'Purok' : 'Barangay'
  const areaName = purokScoped ? purokName : barangay
  const cutoff = String(report?.end || '')
  const lastDay = cutoff ? new Date(Date.UTC(Number(cutoff.slice(0, 4)), Number(cutoff.slice(5, 7)), 0)).getUTCDate() : 0
  return {
    id: 'monthly-disease-history', title: 'Monthly Disease Report History', category: 'Monitoring',
    columns: cols(['month', 'Reporting Month'], ['disease', 'Disease Scope'], [areaKey, areaLabel], ['scope', 'Area Scope'],
      ['cases', 'Recorded Cases'], ['status', 'Reporting Status'], ['cutoff', 'Reporting Cutoff'], ['source', 'Data Source']),
    rows: (report?.monthly_history || []).map((row) => ({ month: reportDate(row.month), disease, [areaKey]: areaName,
      scope: purokScoped ? `${purokName} · ${barangay}` : barangay || 'All barangays', cases: numberOrBlank(row.cases), status: row.cases == null ? 'Missing report' : String(row.month).slice(0, 7) === cutoff.slice(0, 7) && Number(cutoff.slice(8, 10)) < lastDay ? 'Partial month' : 'Recorded',
      cutoff: reportDate(report.end), source: analyticsSourceLabel(report, isTest), isTest,
    })),
  }
}
