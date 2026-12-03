import test from 'node:test'
import assert from 'node:assert/strict'
import { createReportCsv, csvCell, reportDate, reportDateStamp, sortReportRows } from '../src/services/csvExport.js'
import { facilityBarangay, groupReportBarangays, selectReportBarangays } from '../src/services/reportLocations.js'
import { availableReports, buildDiseaseBreakdownReport, buildMonthlyDiseaseReport, buildReportRows, buildStockForecastReport, buildSummary } from '../src/services/reportData.js'

test('internally validated history remains identified in disease and stock exports', () => {
  const report = {
    is_internal_validation: true, start: '2022-01-01', end: '2026-11-30',
    monthly_history: [{ month: '2026-11-01', cases: 0 }],
    disease_barangay_breakdown: [{ disease: 'Dengue', barangay: 'Cotta', cases: 0, latest_cases: 0 }],
  }
  const expected = 'Generated history — Verified for internal validation'
  assert.equal(buildMonthlyDiseaseReport(report, { barangay: 'Cotta' }, 'Dengue').rows[0].source, expected)
  assert.equal(buildDiseaseBreakdownReport(report).rows[0].source, expected)
  assert.equal(buildStockForecastReport([{ is_internal_validation: true, medicine: 'Paracetamol' }], '3 months').rows[0].source, expected)
  assert.equal(buildDiseaseBreakdownReport(report).rows[0].cases, 0)
})

const fixture = () => ({
  patients: [{ barangay: 'Cotta' }, { barangay: 'Gulang-Gulang' }],
  referrals: [{ code: 'REF-1', patient: 'Test, Patient "Ñ"', barangay: 'Cotta', specialty: 'General', status: 'pending', date: '2026-11-18T18:30:00Z' }, { code: 'REF-2', barangay: 'Gulang-Gulang', status: 'completed' }],
  medicineRequests: [
    { id: 'REQ-1', barangay: 'Cotta', rawStatus: 'dispatched', quantity: 12, medicine: 'ORS', status: 'Dispatched' },
    { id: 'REQ-2', barangay: 'Gulang-Gulang', rawStatus: 'released', quantity: 5, medicine: 'ORS', status: 'Delivered' },
    { id: 'REQ-3', barangay: 'Cotta', rawStatus: 'released', patientRequestId: 99, quantity: 2, status: 'Completed' },
    { id: 'REQ-4', barangay: 'Cotta', rawStatus: 'approved', quantity: 1, status: 'Approved' },
  ],
  inventory: [{ id: 'MED-1', barangay: 'Cotta', name: 'ORS', stocks: 0 }, { id: 'MED-2', barangay: '', facility: 'City Health Office', stocks: 20 }],
  patientDistributions: [{ backendId: 1, barangay: 'Cotta', patientName: 'Test Patient', quantity: 1, instructions: 'Line 1, with comma\nLine 2 "quoted"', dosage: '500 mg', type: 'Tablet' }],
  diseaseCases: [{ properties: { barangay: 'Cotta', purok_name: 'Purok 1', cases: 4 } }, { properties: { barangay: 'Gulang-Gulang', purok_name: 'Purok 2', cases: 0 } }],
  surveillance: { signals: [{ id: 1, disease: 'Test disease', barangay: 'Cotta', status: 'under_review', period: '2026-10-01', evidence: { cases: 0, baseline: 2, change_percent: -100 } }] },
})

test('CSV includes category and report headers, a UTF-8 BOM, CRLF and escaped cells', () => {
  const csv = createReportCsv({ category: 'Clinical', title: 'Patient Referrals', columns: [{ key: 'patient', label: 'Patient Name' }], rows: [{ patient: 'Ñ, "Test"\nSecond line' }] })
  assert(csv.startsWith('\uFEFF"Report Category","Report Name","Patient Name"\r\n'))
  assert(csv.includes('"Clinical","Patient Referrals","Ñ, ""Test""\nSecond line"'))
  assert(csv.endsWith('\r\n'))
})

test('spreadsheet formula text is neutralized without altering numeric negatives or zero', () => {
  for (const value of ['=1+1', '+SUM(A1)', '-cmd', '@SUM(A1)', '  =1', '\t=1', '\r=1', '\n=1']) assert(csvCell(value).startsWith('"\''))
  assert.equal(csvCell(-3), '"-3"')
  assert.equal(csvCell(0), '"0"')
  assert.equal(csvCell(null), '""')
  assert.equal(csvCell(NaN), '""')
})

test('barangay groups normalize casing and whitespace and retain unassigned records', () => {
  const rows = [{ barangay: ' Cotta ', id: 1 }, { barangay: 'COTTA', id: 2 }, { barangay: 'Gulang-Gulang', id: 3 }, { barangay: 'No barangay', id: 4 }]
  assert.deepEqual(groupReportBarangays(rows).map(({ key, count }) => [key, count]), [['cotta', 2], ['gulang-gulang', 1], ['', 1]])
  assert.deepEqual(selectReportBarangays(rows, ['cotta']).map((row) => row.id), [1, 2])
  assert.deepEqual(selectReportBarangays(rows, ['']).map((row) => row.id), [4])
  assert.equal(selectReportBarangays(rows, []).length, 0)
  assert.deepEqual(sortReportRows([rows[3], rows[2], rows[0]]).map((row) => row.id), [1, 3, 4])
})

test('facility locations never invent a barangay for a city office or unknown facility', () => {
  assert.equal(facilityBarangay({ name: 'Cotta Barangay Health Center', facility_type: 'bhc' }), 'Cotta')
  assert.equal(facilityBarangay({ name: 'BHC Gulang-Gulang' }), 'Gulang-Gulang')
  assert.equal(facilityBarangay({ name: 'Lucena City Health Office', facility_type: 'cho' }), '')
  assert.equal(facilityBarangay({ name: 'Unknown Facility' }), '')
  assert.equal(facilityBarangay(null), '')
})

test('distribution reports exclude patient pharmacy referrals and undispatched supply requests', () => {
  const reports = buildReportRows(fixture())
  assert.deepEqual(reports.distributions.map((row) => row.reference), ['REQ-1', 'REQ-2'])
  assert.equal(reports.medicineRequests.find((row) => row.reference === 'REQ-3').requestType, 'Patient Pharmacy Referral')
  assert.equal(reports.medicineRequests.find((row) => row.reference === 'REQ-1').requestType, 'BHC Supply Request')
})

test('all report definitions have stable labeled columns and support empty data', () => {
  const data = fixture(), records = buildReportRows(data)
  for (const role of ['cho', 'bhc', 'opd', 'pharmacist', 'doctor']) {
    const summary = buildSummary(data, role)
    for (const definition of availableReports(role)) {
      assert.equal(new Set(definition.columns.map((column) => column.key)).size, definition.columns.length)
      assert(definition.columns.every((column) => column.label && column.key))
      const rows = definition.id === 'summary' ? summary.rows : records[definition.id]
      assert(Array.isArray(rows))
      assert(createReportCsv({ ...definition, rows }).includes(`"${definition.title}"`))
      assert(createReportCsv({ ...definition, rows: [] }).includes('"Report Category","Report Name"'))
    }
  }
  assert.deepEqual(availableReports('opd').map((report) => report.id), ['summary', 'referrals'])
  assert(!availableReports('pharmacist').some((report) => ['referrals', 'patientDistributions', 'outbreaks'].includes(report.id)))
})

test('summary totals reconcile across barangays and show failed sources as unavailable', () => {
  const data = fixture(), summary = buildSummary(data, 'cho', { inventory: true })
  assert.equal(summary.cards.find((card) => card.label === 'Inventory Entries').value, null)
  assert(summary.rows.filter((row) => row.metric === 'Inventory Entries').every((row) => row.value === null && row.dataStatus === 'Unavailable'))
  assert.equal(summary.rows.filter((row) => row.metric === 'Patient Referrals').reduce((sum, row) => sum + row.value, 0), data.referrals.length)
  assert.equal(summary.cards.find((card) => card.label === 'Recorded Disease Cases').value, 4)
})

test('timestamps and filenames use Manila dates, including a UTC date boundary', () => {
  assert.equal(reportDate('2026-11-18T18:30:00Z'), '2026-11-19 02:30:00')
  assert.equal(reportDateStamp(new Date('2026-11-18T18:30:00Z')), '2026-11-19')
  assert.equal(reportDate('2026-11-18'), '2026-11-18')
  assert.equal(reportDate('invalid'), '')
})

test('stock CSV distinguishes unavailable predictions from zero and marks synthetic data', () => {
  const report = buildStockForecastReport([{ barangay: 'Cotta', usable_stock: 0, forecast_total_units: null, is_test: true }], '3 months')
  assert.equal(report.rows[0].stock, 0)
  assert.equal(report.rows[0].demand, '')
  assert.equal(report.rows[0].isTest, true)
  assert(report.rows[0].source.includes('TEST'))
  assert(report.columns.some((column) => column.key === 'barangay'))
  assert(createReportCsv(report).includes('"Medicine Planning","Medicine Stock Forecasts"'))
})

test('monthly reports preserve missing months, recorded zero, partial months, and applied scope', () => {
  const data = { end: '2026-11-19', monthly_history: [{ month: '2026-09-01', cases: null }, { month: '2026-10-01', cases: 0 }, { month: '2026-11-01', cases: 2 }] }
  const report = buildMonthlyDiseaseReport(data, { barangay: 'Cotta', test_dataset_id: '1' }, 'All diseases')
  assert.deepEqual(report.rows.map((row) => [row.cases, row.status]), [['', 'Missing report'], [0, 'Recorded'], [2, 'Partial month']])
  assert(report.rows.every((row) => row.barangay === 'Cotta' && row.isTest))
  const breakdown = buildDiseaseBreakdownReport({ start: '2026-01-01', end: '2026-11-19', disease_barangay_breakdown: [{ disease: 'Test disease', barangay: 'Gulang-Gulang', cases: 0, latest_cases: null }] })
  assert.equal(breakdown.rows[0].cases, 0)
  assert.equal(breakdown.rows[0].latest, '')
})
