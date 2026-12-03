export function reportingToday() {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date()).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function historyDateError(start, end, today) {
  if (end && end > today) return 'History cutoff must be today or earlier. Choose future months using Forecast ahead.'
  if (start && start > today) return 'Training start date must be in the past. Use available history to restore the recorded date range.'
  if (start && end && start > end) return 'Training start date must be on or before the history cutoff.'
  if (start && (Date.parse(end || today) - Date.parse(start)) / 86400000 > 1862) return 'Choose up to 60 months of past records, or click Use available history.'
  return ''
}

export function forecastDateWindow(cutoff, horizon) {
  const end = new Date(`${cutoff}T00:00:00`)
  if (Number.isNaN(end.getTime())) return ''
  const isComplete = end.getDate() === new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate()
  const first = new Date(end.getFullYear(), end.getMonth() + (isComplete ? 1 : 0), 1)
  const last = new Date(first.getFullYear(), first.getMonth() + Number(horizon) - 1, 1)
  const label = (day) => day.toLocaleDateString('en-PH', { month: 'short', year: 'numeric' })
  return Number(horizon) === 1 ? label(first) : `${label(first)} – ${label(last)}`
}
