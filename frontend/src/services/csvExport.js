import { barangayKey } from './reportLocations.js'

export function reportDateStamp(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date)
  const part = (type) => parts.find((item) => item.type === type).value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function reportDate(value) {
  if (!value) return ''
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) return String(value)
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(date)
  const part = (type) => parts.find((item) => item.type === type).value
  return `${part('year')}-${part('month')}-${part('day')} ${part('hour')}:${part('minute')}:${part('second')}`
}

export function csvCell(value) {
  let text = value == null || (typeof value === 'number' && !Number.isFinite(value)) ? '' : String(value)
  // Preserve text as text when a spreadsheet would otherwise execute a formula.
  if (typeof value === 'string' && (/^[=+@-]/.test(text.trimStart()) || /^[\t\r\n]/.test(text))) text = "'" + text
  return `"${text.replaceAll('"', '""')}"`
}

export function sortReportRows(rows) {
  return [...rows].sort((a, b) => {
    const left = barangayKey(a.barangay), right = barangayKey(b.barangay)
    const locationOrder = left === right ? 0 : !left ? 1 : !right ? -1 : left.localeCompare(right, 'en-PH', { numeric: true })
    return locationOrder || String(a.metricCategory || a.category || a.status || '').localeCompare(String(b.metricCategory || b.category || b.status || ''), 'en-PH', { numeric: true })
  })
}

export function createReportCsv({ title, category, columns, rows }) {
  const headers = ['Report Category', 'Report Name', ...columns.map((column) => column.label)]
  const data = sortReportRows(rows).map((row) => [category, title, ...columns.map((column) => row[column.key])])
  return '\uFEFF' + [headers, ...data].map((row) => row.map(csvCell).join(',')).join('\r\n') + '\r\n'
}

export function downloadReportCsv(report) {
  const id = report.id.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().replace(/[^a-z0-9-]/g, '-')
  const filename = `medicena-${report.rows.some((row) => row.isTest) ? 'TEST-' : ''}${id}-${reportDateStamp()}.csv`
  const blob = new Blob([createReportCsv(report)], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.hidden = true
  document.body.append(link)
  try { link.click() } finally {
    link.remove()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return filename
}
