const missingLocations = new Set(['', 'no barangay', 'barangay not set', 'not set', 'not recorded', 'unknown', 'n/a'])

export function reportBarangay(value) {
  const name = String(value ?? '').trim().replace(/\s+/g, ' ')
  return missingLocations.has(name.toLowerCase()) ? '' : name
}

export function facilityBarangay(facility = {}) {
  if (!facility) return ''
  if (facility.facility_type === 'cho') return ''
  const explicit = reportBarangay(facility.barangay || facility.barangay_designation)
  if (explicit) return explicit
  const name = String(facility.name || '').trim()
  const suffix = /\s+(?:barangay health cent(?:er|re)|bhc)$/i
  const prefix = /^(?:barangay health cent(?:er|re)|bhc)\s*[-:]?\s+/i
  if (suffix.test(name)) return reportBarangay(name.replace(suffix, ''))
  if (prefix.test(name)) return reportBarangay(name.replace(prefix, ''))
  return ''
}

export const barangayKey = (value) => reportBarangay(value).toLocaleLowerCase('en-PH')

export function groupReportBarangays(rows) {
  const groups = new Map()
  for (const row of rows) {
    const name = reportBarangay(row.barangay)
    const key = barangayKey(name)
    if (!groups.has(key)) groups.set(key, { key, name: name || 'Without a recorded barangay', count: 0 })
    groups.get(key).count++
  }
  return [...groups.values()].sort((a, b) => a.key === '' ? 1 : b.key === '' ? -1 : a.name.localeCompare(b.name, 'en-PH', { numeric: true }))
}

export function selectReportBarangays(rows, selectedKeys) {
  const selected = new Set(selectedKeys)
  return rows.filter((row) => selected.has(barangayKey(row.barangay)))
}
