import api, { getShared } from '../api'

export const fetchDiseases = async () => {
  const response = await getShared('diseases/')
  return response.data
}

export const fetchPurokDiseaseMap = async ({ diseaseId = '', barangay = '', purokFid = '', startDate = '', endDate = '' } = {}) => {
  const params = {
    ...(diseaseId ? { disease_id: diseaseId } : {}),
    ...(barangay ? { barangay } : {}),
    ...(purokFid ? { purok_fid: purokFid } : {}),
    ...(startDate ? { start_date: startDate } : {}),
    ...(endDate ? { end_date: endDate } : {}),
  }
  const response = await getShared('gis/purok-disease-map/', { params })
  return response.data
}

export const fetchPuroks = async (barangay) => {
  const response = await getShared('gis/puroks/', { params: { barangay } })
  return response.data
}

export const fetchOutbreakAnalytics = async (params = {}) => {
  const response = await getShared('analytics/outbreaks/', { params })
  return response.data
}

export const fetchForecastAnalysis = (filters = {}) => fetchOutbreakAnalytics({ ...filters, mode: 'forecast' })
export const fetchAnalyticsOverview = (filters = {}) => fetchOutbreakAnalytics({ ...filters, mode: 'overview' })
export const fetchMonitoringPreview = () => fetchOutbreakAnalytics({ mode: 'preview' })
export const fetchSurveillanceSignals = (filters = {}) => fetchAnalyticsOverview({ ...filters, section: 'signals' })
export const fetchAnalyticsImports = async () => (await getShared('analytics/imports/')).data
export const importAnalyticsCsv = async (data) => (await api.post('analytics/imports/', data)).data
export const downloadAnalyticsTemplate = async (test = false) => (await api.get('analytics/imports/', { params: { template: test ? 'test' : 'verified' }, responseType: 'blob' })).data

export const fetchMedicineForecast = async (params) => (await getShared('analytics/medicine/', { params })).data
export const fetchMedicineAssociations = async () => (await getShared('analytics/associations/')).data

export const refreshAnalyticsAlerts = async () => (await api.post('analytics/refresh/')).data
export const fetchSurveillanceRecipients = async (id) => (await api.get(`analytics/signals/${id}/recipients/`)).data
export const fetchSurveillanceAdvisory = async (id, { demo = false } = {}) => (await getShared(
  demo ? `analytics/imports/${id}/signals/advisory/` : `analytics/signals/${id}/advisory/`,
)).data
export const reviewSurveillanceSignal = async (id, payload) => (await api.post(`analytics/signals/${id}/review/`, payload)).data
export const fetchTestSurveillanceRecipients = async (batchId, signalId, filters = {}) => (await api.get(`analytics/imports/${batchId}/signals/recipients/`, { params: { ...filters, signal_id: signalId } })).data
export const reviewTestSurveillanceSignal = async (batchId, filters, payload) => (await api.post(`analytics/imports/${batchId}/signals/review/`, { ...filters, ...payload })).data
export const reviewStockRecommendation = async (id, payload) => (await api.post(`analytics/restock/${id}/review/`, payload)).data
export const approveDiseaseSource = async (payload) => (await api.post('analytics/source-approval/', payload)).data
export const saveMedicineAssociation = async (payload) => (await api.post('analytics/associations/', payload)).data
export const fetchPlanningPolicy = async () => (await getShared('analytics/planning-policy/')).data
export const updatePlanningPolicy = async (payload) => (await api.patch('analytics/planning-policy/', payload)).data
export const requestRecommendedStock = async (id) => (await api.post(`analytics/restock/${id}/request/`)).data

export function analyticsError(error, fallback) {
  const data = error.response?.data
  if (typeof data === 'string' && !data.startsWith('<')) return data
  if (data && typeof data === 'object') {
    const message = Object.values(data).flat().find((item) => typeof item === 'string')
    if (message) return message
  }
  return fallback
}
