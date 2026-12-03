function firstMessage(value) {
  if (typeof value === 'string') return value.trim()
  if (!value || typeof value !== 'object') return ''
  return Object.values(value).map(firstMessage).find(Boolean) || ''
}

export function getApiErrorMessage(error, fallback, unavailable = fallback) {
  const response = error?.response
  if (!response) return unavailable
  const data = response.data
  // Delivery failures contain a deliberate user-facing message. Keep other
  // server errors generic so database and proxy details cannot leak into forms.
  if (response.status === 503 && data?.code === 'verification_delivery_failed') {
    return typeof data.detail === 'string' ? data.detail.trim() || unavailable : unavailable
  }
  if (response.status >= 500) return unavailable
  if (typeof data === 'string' && /^\s*</.test(data)) return fallback
  return firstMessage(data?.detail) || firstMessage(data) || fallback
}
