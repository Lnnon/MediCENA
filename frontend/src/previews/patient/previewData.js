import api from '../../api'

export const demoUser = { id: 900001, first_name: 'ALEX', last_name: 'REYES', username: 'alex-reyes-demo', email: 'alex.reyes@example.test', role: 'patient', is_active: true, must_change_password: false }
export const demoProfile = { id: 900001, user: demoUser, date_of_birth: '1998-06-15', sex: 'male', civil_status: 'single', barangay: 'IBABANG IYAM', contact_number: '', address: 'IBABANG IYAM, LUCENA CITY' }
const facility = { id: 900001, name: 'IBABANG IYAM BARANGAY HEALTH CENTER' }
const doctor = { id: 900002, first_name: 'JAMIE', last_name: 'CRUZ' }
const referrer = { first_name: 'SAM', last_name: 'SANTOS' }
const reference = { patient_detail: demoProfile, source_facility_detail: facility, destination_facility_detail: { name: 'CITY HEALTH OFFICE' }, reason: 'GENERAL CONSULTATION', specialty: 'GP', referred_by_detail: referrer, assigned_doctor_detail: doctor, assigned_doctor: doctor.id }
const referrals = [
  { ...reference, id: 900001, status: 'accepted', created_at: '2026-11-30T08:45:00+08:00' },
  { ...reference, id: 900002, status: 'completed', created_at: '2026-10-15T09:00:00+08:00' },
  { ...reference, id: 900003, status: 'completed', reason: 'FOLLOW-UP CONSULTATION', created_at: '2026-09-08T10:00:00+08:00' },
]
const distribution = { id: 900001, patient: demoProfile.id, patient_name: 'ALEX REYES', patient_barangay: 'IBABANG IYAM', medicine_detail: { name: 'PARACETAMOL', dosage: '500 MG', medicine_type: 'Tablet' }, facility_detail: facility, quantity: 6, instructions: 'Follow the instructions on your prescription.', distributed_at: '2026-10-15T10:00:00+08:00' }
const requests = [
  { id: 900001, patient: demoProfile.id, patient_name: 'ALEX REYES', patient_barangay: 'IBABANG IYAM', bhc_facility_detail: facility, medicine_name: 'PARACETAMOL', medicine_type: 'Tablet', dosage: '500 MG', quantity: 10, status: 'requested', created_at: '2026-11-30T10:00:00+08:00', updated_at: '2026-11-30T10:00:00+08:00' },
  { id: 900002, patient: demoProfile.id, patient_name: 'ALEX REYES', patient_barangay: 'IBABANG IYAM', bhc_facility_detail: facility, medicine_name: 'CETIRIZINE', medicine_type: 'Tablet', dosage: '10 MG', quantity: 10, status: 'available', created_at: '2026-11-29T10:00:00+08:00', updated_at: '2026-11-30T10:00:00+08:00' },
  { id: 900003, patient: demoProfile.id, patient_name: 'ALEX REYES', patient_barangay: 'IBABANG IYAM', bhc_facility_detail: facility, medicine_name: 'PARACETAMOL', medicine_type: 'Tablet', dosage: '500 MG', quantity: 6, status: 'received', created_at: '2026-10-15T09:00:00+08:00', updated_at: '2026-10-15T10:00:00+08:00' },
]
export const demoNotifications = [
  { id: 900001, type: 'referral', title: 'Your referral has been accepted', message: 'The City Health Office has accepted your referral REF-900001.', targetPage: 'currentReferral', objectType: 'referral', read: false, createdAt: '2026-12-01T08:45:00+08:00' },
  { id: 900002, type: 'medicine', title: 'Your medicine request has an update', message: 'Your Barangay Health Center has accepted request PMR-900002.', targetPage: 'medicineRequest', objectType: 'patient_medicine_request', read: false, createdAt: '2026-11-30T10:00:00+08:00' },
  { id: 900003, type: 'system', title: 'Welcome to your patient account', message: 'Your referrals, medicine requests, and account information are available in your patient portal.', targetPage: 'profile', read: true, createdAt: '2026-11-29T09:00:00+08:00' },
]
const rawNotification = notice => ({ id: notice.id, notification_type: notice.type, title: notice.title, message: notice.message, target_page: notice.targetPage, object_type: notice.objectType, is_read: notice.read, created_at: notice.createdAt })

// Only patient-preview.html imports this harness. Both storage surfaces are
// memory-only and this adapter never sends requests to the real backend.
export function installPreviewData() {
  if (!window.location.pathname.endsWith('/patient-preview.html')) throw new Error('Open the separate patient preview page.')
  const createMemoryStorage = initial => {
    const values = new Map(Object.entries(initial))
    return { getItem: key => values.get(String(key)) ?? null, setItem: (key, value) => values.set(String(key), String(value)), removeItem: key => values.delete(String(key)), clear: () => values.clear(), key: index => [...values.keys()][index] ?? null, get length() { return values.size } }
  }
  Object.defineProperty(window, 'localStorage', { configurable: true, value: createMemoryStorage({ user: JSON.stringify(demoUser), access: 'local-design-preview' }) })
  Object.defineProperty(window, 'sessionStorage', { configurable: true, value: createMemoryStorage({}) })
  let preferences = { sms_enabled: false, phone_number: '', categories: ['referral', 'medicine'], sms_configured: false }
  api.defaults.adapter = async config => {
    const path = config.url.replace(/^\/?api\//, '').split('?')[0]
    const payload = typeof config.data === 'string' ? JSON.parse(config.data) : config.data || {}
    let data
    if (path === 'auth/me/') data = demoUser
    else if (path === 'referrals/') data = referrals
    else if (path === 'patient-medicine-distributions/') data = [distribution]
    else if (path === 'auth/patient-profile/') {
      if (config.method === 'patch') {
        Object.assign(demoUser, { first_name: payload.first_name, last_name: payload.last_name, email: payload.email })
        demoProfile.contact_number = payload.contact_number
      }
      data = demoProfile
    } else if (path === 'auth/account-status/') { demoUser.is_active = payload.is_active; data = demoUser }
    else if (path === 'auth/change-password/') data = { detail: 'Preview complete. Your real password has not changed.', user: demoUser }
    else if (path === 'patient-medicine-requests/') data = requests
    else if (path === 'patient-medicine-requests/batch/' && config.method === 'post') {
      const items = JSON.parse(payload.get('items') || '[]')
      data = items.map((item, index) => ({ ...requests[0], id: 900010 + requests.length + index, batch: 900010 + requests.length, ...item, created_at: '2026-12-01T10:00:00+08:00', status: 'requested', notes: payload.get('notes') || '' }))
      requests.unshift(...data)
    } else if (path === 'notifications/') data = demoNotifications.map(rawNotification)
    else if (path === 'notifications/mark-read/') { demoNotifications.forEach(n => { n.read = true }); data = {} }
    else if (/^notifications\/\d+\/$/.test(path)) { const n = demoNotifications.find(n => n.id === Number(path.split('/')[1])); if (n) n.read = true; data = n ? rawNotification(n) : {} }
    else if (path === 'notifications/preferences/') { if (config.method === 'patch') preferences = { ...preferences, ...payload }; data = preferences }
    else if (path === 'notifications/delivery-logs/') data = []
    else if (path === 'address/lucena-city/') data = { barangays: ['IBABANG IYAM'], city: 'LUCENA CITY', province: 'QUEZON' }
    else throw new Error(`This action is not connected in the design preview: ${path}`)
    return { config, data: structuredClone(data), status: 200, statusText: 'OK', headers: {} }
  }
}
