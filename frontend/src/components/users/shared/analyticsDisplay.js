export const displayNumber = (value) => value == null ? '—' : Number(value).toLocaleString('en-PH', { maximumFractionDigits: 2 })
export const dateLabel = (value) => value ? new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }) : '—'
export const stockKey = (row) => `${row.facility_id}-${row.variant_key}`
export const riskOrder = ['out_of_stock', 'critical', 'low', 'adequate', 'insufficient_data']
export const riskLabel = { out_of_stock: 'Out of Stock', critical: 'Critical Stock', low: 'Low Stock', adequate: 'Adequate', insufficient_data: 'Insufficient Data' }
