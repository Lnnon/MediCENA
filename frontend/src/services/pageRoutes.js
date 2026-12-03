import { STAFF_REGISTRATION_HASH } from './staffRegistrationDraft.js'

const accountPages = {
  dashboard: 'dashboard', profile: 'profile', settings: 'settings', notifications: 'notifications',
}
const monitoringPages = {
  healthMap: 'health-map', analytics: 'analytics', analyticsDetail: 'analytics/details', reports: 'reports',
}

export const workspacePages = {
  cho: {
    ...accountPages, ...monitoringPages,
    patients: 'patients', trackPatients: 'patients/progress', incoming: 'referrals', referred: 'referrals/doctors',
    medicineRequests: 'medicine/requests', distribution: 'medicine/inventory', patientDistributions: 'medicine/distributions',
    predictiveAnalytics: 'predictive-analytics', onlineUsers: 'staff/online', activity: 'staff/activity', manageUsers: 'staff/users',
  },
  bhc: {
    ...accountPages, ...monitoringPages,
    patients: 'patients', trackPatients: 'patients/progress', referred: 'referrals',
    inventory: 'medicine/inventory', medicineRequests: 'medicine/requests', medicineDistribution: 'medicine/distributions',
    stockAnalytics: 'medicine/forecast',
  },
  opd: {
    ...accountPages, patients: 'patients', incoming: 'referrals/incoming', referrals: 'referrals/manage', reports: 'reports',
  },
  doctor: { ...accountPages, patients: 'patients', referrals: 'referrals', consultation: 'consultations' },
  pharmacist: {
    ...accountPages, inventory: 'medicine/inventory', medicineRequests: 'medicine/requests',
    patientMedicineRequests: 'medicine/patient-requests', prescriptions: 'medicine/prescriptions', reports: 'reports',
  },
  patient: {
    ...accountPages, currentReferral: 'referrals/current', pastReferral: 'referrals/history', medicineRequest: 'medicine/requests',
  },
}

export function workspacePage(role, location) {
  const pathname = location.pathname.replace(/\/+$/, '')
  return Object.keys(workspacePages[role] || {}).find((page) => pathname === workspacePath(role, page)) || 'dashboard'
}

export function workspacePath(role, page) {
  return `/${role}/${workspacePages[role]?.[page] || 'dashboard'}`
}

export function publicPage(location) {
  if (location.hash.startsWith('#reset-password?') || location.pathname === '/reset-password') return 'passwordReset'
  if (location.hash === STAFF_REGISTRATION_HASH || location.pathname === '/register') return 'register'
  return location.pathname === '/login' ? 'login' : 'landing'
}

export function applicationPath(page, location) {
  // The application owns the account; its dashboard owns the page within that account.
  if (Object.hasOwn(workspacePages, page)) return workspacePath(page, workspacePage(page, location))
  if (page === 'patientFirstLoginPassword') return '/patient/change-password'
  if (page === 'register') return `/register${STAFF_REGISTRATION_HASH}`
  if (page === 'passwordReset') return `/reset-password${location.hash.startsWith('#reset-password?') ? location.hash : ''}`
  if (page === 'login') return '/login'
  const landingAnchors = ['#home', '#services', '#how-it-works', '#find-us']
  return `/${landingAnchors.includes(location.hash) ? location.hash : ''}`
}

export function syncPageAddress(path, { replace = false, browser = window } = {}) {
  const current = browser.location.pathname + browser.location.search + browser.location.hash
  if (current === path) return
  browser.history[replace ? 'replaceState' : 'pushState'](browser.history.state, '', path)
}
