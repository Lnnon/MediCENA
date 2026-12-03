import StatusBadge from '../shared/StatusBadge'
import '../shared/MedicalWorkspace.css'
import {
  Activity,
  AlertTriangle,
  CalendarDays,
  FileText,
  HeartPulse,
  Loader2,
  MapPin,
  Pill,
  UserRound,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import PatientNavbar from './PatientNavbar'
import CompactDashboardHero from '../shared/CompactDashboardHero'
import PatientCurrentReferral from './PatientCurrentReferral'
import PatientMedicineRequest from './PatientMedicineRequest'
import PatientPastReferrals from './PatientPastReferrals'
import PatientSettings from './PatientSettings'
import DiseaseAlertDialog from '../shared/DiseaseAlertDialog'
import { getStoredUser } from '../../../services/authUser'
import { fetchPatientMedicineDistributions } from '../../../services/medicines'
import { fetchNotifications, markNotificationRead, markNotificationsRead } from '../../../services/notifications'
import { fetchReferrals } from '../../../services/referrals'
import { isPastPatientReferral, sortPatientReferrals } from '../../../services/patientReferrals'
import { fetchCurrentPatientProfile } from '../../../services/users'
import { getPatientAccountCode } from '../../../services/patients'
import NotificationsPage from '../shared/NotificationsPage'
import { usePageNavigation } from '../shared/pageNavigation'
import ProfilePage from '../shared/ProfilePage'
import pollWhileVisible from '../shared/pollWhileVisible'
import './PatientStyle.css'
import './PatientLayout.css'
import './PatientPagesUI.css'
import './PatientConnections.css'

const formatDisplayDate = (value = new Date()) => new Intl.DateTimeFormat('en-US', {
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  weekday: 'long',
}).format(value)

const formatShortDate = (value) => {
  if (!value) return ''
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', day: '2-digit', month: 'short', year: 'numeric' }).format(date) : 'Date unavailable'
}

const formatStatus = (status) =>
  status ? status.charAt(0).toUpperCase() + status.slice(1).replace('-', ' ') : 'Pending'

const sortByNewest = (items, dateField) =>
  [...items].sort((firstItem, secondItem) => new Date(secondItem[dateField] || 0) - new Date(firstItem[dateField] || 0))

function PatientReferral({ onLogout }) {
  const [sidebarOpen, setSidebarOpen] = useState(true)
  const [page, setPage] = usePageNavigation('dashboard', { role: 'patient' })
  const [referrals, setReferrals] = useState([])
  const [medicineHistory, setMedicineHistory] = useState([])
  const [currentUser, setCurrentUser] = useState(() => getStoredUser())
  const [patientProfile, setPatientProfile] = useState(null)
  const [notifications, setNotifications] = useState([])
  const [diseaseAlertNotification, setDiseaseAlertNotification] = useState(null)
  const [isDashboardLoading, setIsDashboardLoading] = useState(true)
  const [dashboardError, setDashboardError] = useState('')
  const [focusedReferralId, setFocusedReferralId] = useState(null)
  const [medicineHistoryTab, setMedicineHistoryTab] = useState(null)
  const [notificationError, setNotificationError] = useState('')

  const openPage = (nextPage, { referralId = null, historyTab = null } = {}) => {
    setFocusedReferralId(referralId)
    setMedicineHistoryTab(historyTab)
    setPage(nextPage)
  }
  const openReferral = (referral) => openPage(isPastPatientReferral(referral) ? 'pastReferral' : 'currentReferral', { referralId: referral.id })

  useEffect(() => {
    let isMounted = true

    const loadPatientDashboard = async () => {
      const [userResult, referralResult, medicineResult] = await Promise.allSettled([
        fetchCurrentPatientProfile(),
        fetchReferrals(),
        fetchPatientMedicineDistributions(),
      ])

      if (!isMounted) return
      if (userResult.status === 'fulfilled') {
        setCurrentUser(userResult.value.user)
        setPatientProfile(userResult.value)
      }
      if (referralResult.status === 'fulfilled') setReferrals(sortPatientReferrals(referralResult.value))
      if (medicineResult.status === 'fulfilled') setMedicineHistory(sortByNewest(medicineResult.value, 'distributedAt'))
      const unavailable = [[userResult, 'account'], [referralResult, 'referral'], [medicineResult, 'medicine history']]
        .filter(([result]) => result.status === 'rejected').map(([, label]) => label)
      setDashboardError(unavailable.length ? `Unable to refresh ${unavailable.join(', ')} records. Please try again shortly.` : '')
      setIsDashboardLoading(false)
    }

    const stop = pollWhileVisible(loadPatientDashboard, 10000)

    return () => {
      isMounted = false
      stop()
    }
  }, [])

  useEffect(() => {
    let isMounted = true

    const loadNotifications = async () => {
      try {
        const backendNotifications = await fetchNotifications()
        if (isMounted) setNotifications(backendNotifications)
      } catch {
        // Keep the patient dashboard usable if notifications are temporarily unavailable.
      }
    }

    loadNotifications()
    const intervalId = window.setInterval(loadNotifications, 5000)

    return () => {
      isMounted = false
      window.clearInterval(intervalId)
    }
  }, [])

  const activeReferralCount = referrals.filter((referral) => !isPastPatientReferral(referral)).length
  const latestReferral = referrals[0]
  const latestMedicine = medicineHistory[0]
  const visibleReferrals = referrals.slice(0, 5)
  const visibleMedicineHistory = medicineHistory.slice(0, 5)
  const unreadCount = notifications.filter((notification) => !notification.read).length
  const patientName = useMemo(
    () =>
      [currentUser?.first_name, currentUser?.last_name].filter(Boolean).join(' ') ||
      currentUser?.username ||
      'Patient',
    [currentUser],
  )

  const handleNotificationOpen = async (notification) => {
    setNotifications((currentNotifications) =>
      currentNotifications.map((item) => (item.id === notification.id ? { ...item, read: true } : item)),
    )
    markNotificationRead(notification.id).catch(() => null)

    if (['surveillance_signal', 'demo_surveillance_signal'].includes(notification.objectType)) {
      setDiseaseAlertNotification(notification)
      return
    }

    if (['currentReferral', 'referral', 'trackPatients', 'pastReferral', 'history'].includes(notification.targetPage)) {
      const referral = referrals.find((item) => String(item.id) === String(notification.objectId))
      if (referral) openReferral(referral)
      else openPage(['pastReferral', 'history'].includes(notification.targetPage) ? 'pastReferral' : 'currentReferral', { referralId: notification.objectId })
      return
    }

    if (['settings', 'notifications'].includes(notification.targetPage)) {
      openPage(notification.targetPage)
      return
    }

    if (notification.targetPage === 'medicineRequest') {
      openPage('medicineRequest')
      return
    }

    openPage('dashboard')
  }

  const handleMarkAllNotificationsRead = async () => {
    try {
      const readIds = await markNotificationsRead(notifications)
      setNotifications((currentNotifications) =>
        currentNotifications.map((item) => readIds.has(item.id) ? { ...item, read: true } : item),
      )
      setNotificationError('')
    } catch {
      setNotificationError('Unable to mark notifications as read. Please try again.')
    }
  }

  return (
    <div className={`patient-shell patient-workspace medical-workspace ${sidebarOpen ? '' : 'sidebar-collapsed'}`}>
      <PatientNavbar
        sidebarOpen={sidebarOpen}
        onSidebarOpenChange={setSidebarOpen}
        activePage={page}
        currentUser={currentUser}
        notifications={notifications}
        unreadCount={unreadCount}
        onLogout={onLogout}
        onOpenDashboard={() => openPage('dashboard')}
        onOpenCurrentReferral={() => openPage('currentReferral')}
        onOpenPastReferral={() => openPage('pastReferral')}
        onOpenMedicineRequest={() => openPage('medicineRequest')}
        onOpenProfile={() => openPage('profile')}
        onOpenSettings={() => openPage('settings')}
        onNotificationOpen={handleNotificationOpen}
        onViewAllNotifications={() => openPage('notifications')}
        onMarkAllRead={handleMarkAllNotificationsRead}
      />

      <main id="patient-dashboard" className="patient-main">
        {notificationError && <p className="patient-dashboard-alert" role="alert">{notificationError}</p>}
        {page === 'dashboard' && <CompactDashboardHero role="patient" onNavigate={openPage} />}
        {page === 'profile' ? (
          <div className="cho-profile-styled"><ProfilePage roleLabel="Patient" onProfileUpdated={setCurrentUser} /></div>
        ) : page === 'settings' ? (
          <PatientSettings />
        ) : page === 'currentReferral' ? (
          <PatientCurrentReferral key={focusedReferralId || 'current'} referralId={focusedReferralId} onOpenPastReferrals={() => openPage('pastReferral')} />
        ) : page === 'pastReferral' ? (
          <PatientPastReferrals key={focusedReferralId || 'history'} referralId={focusedReferralId} />
        ) : page === 'medicineRequest' ? (
          <PatientMedicineRequest key={medicineHistoryTab || 'requests'} initialHistoryTab={medicineHistoryTab} />
        ) : page === 'notifications' ? (
          <NotificationsPage
            notifications={notifications}
            onNotificationOpen={handleNotificationOpen}
            onMarkAllRead={handleMarkAllNotificationsRead}
          />
        ) : (
          <>
        <div className="patient-page-heading">
          <div>
            <span>Patient Portal</span>
            <h1>Dashboard</h1>
            <p>Track your referral status and view important health coordination updates.</p>
          </div>
          <div className="patient-date-card">
            <CalendarDays size={18} />
            <span>{formatDisplayDate()}</span>
          </div>
        </div>

        <section className="patient-stats-grid">
          <article className="patient-stat-card">
            <div className="patient-stat-icon">
              <HeartPulse size={24} />
            </div>
            <span>Active Referral</span>
            <strong>{isDashboardLoading ? '-' : activeReferralCount}</strong>
          </article>
          <article className="patient-stat-card">
            <div className="patient-stat-icon">
              <Activity size={24} />
            </div>
            <span>Status Updates</span>
            <strong>{isDashboardLoading ? '-' : referrals.length}</strong>
          </article>
          <article className="patient-stat-card">
            <div className="patient-stat-icon">
              <FileText size={24} />
            </div>
            <span>Records</span>
            <strong>{isDashboardLoading ? '-' : referrals.length + medicineHistory.length}</strong>
          </article>
        </section>

        {dashboardError && (
          <div className="patient-dashboard-alert">
            <AlertTriangle size={16} />
            {dashboardError}
          </div>
        )}

        <section id="patient-referral" className="patient-content-grid">
          <article className="patient-panel">
            <div className="patient-panel-heading">
              <div>
                <span>Referral</span>
                <h2>Referral Timeline</h2>
              </div>
              <button className="patient-page-link" type="button" onClick={() => openPage('currentReferral')}><MapPin size={15} />Current Referral</button>
            </div>
            <div className="patient-table">
              {isDashboardLoading ? (
                <div className="patient-empty-state">
                  <Loader2 className="cho-map-spin" size={16} />
                  Loading referral timeline...
                </div>
              ) : visibleReferrals.length > 0 ? visibleReferrals.map((referral) => (
                <div className="patient-table-row" key={referral.id}>
                  <div>
                    <strong>{referral.referredTo}</strong>
                    <span>{referral.code} | {referral.chiefComplaint}</span>
                    <time>{formatShortDate(referral.date)}</time>
                  </div>
                  <div className="patient-dashboard-row-actions"><StatusBadge status={referral.status}>{formatStatus(referral.status)}</StatusBadge><button className="patient-page-link" type="button" onClick={() => openReferral(referral)} aria-label={`View referral ${referral.code}`}>View Referral</button></div>
                </div>
              )) : (
                <div className="patient-empty-state">Your referral timeline will appear here.</div>
              )}
            </div>
          </article>

          <article className="patient-panel">
            <div className="patient-panel-heading">
              <div>
                <span>Profile</span>
                <h2>Patient Information</h2>
              </div>
              <UserRound size={18} />
            </div>
            <div className="patient-info">
              <strong>{patientName}</strong>
              <span>Patient ID: {patientProfile?.id ? getPatientAccountCode({ id: patientProfile.id, createdAt: patientProfile.user?.date_joined }) : 'Not available'}</span>
              <p>
                {latestReferral
                  ? `Latest referral: ${formatStatus(latestReferral.status)} at ${latestReferral.referredTo}.`
                  : 'Latest referral: No referral record yet.'}
              </p>
              <button className="patient-page-link" type="button" onClick={() => openPage('profile')}>View Profile</button>
              <p>
                {latestMedicine
                  ? `Latest medicine: ${latestMedicine.quantity} ${latestMedicine.medicineName} from ${latestMedicine.facility || 'BHC'}.`
                  : 'Latest medicine: No distributed medicine record yet.'}
              </p>
            </div>
          </article>

          <article className="patient-panel patient-panel-wide">
            <div className="patient-panel-heading">
              <div>
                <span>Medicine</span>
                <h2>Medicine Distribution History</h2>
              </div>
              <button className="patient-page-link" type="button" onClick={() => openPage('medicineRequest', { historyTab: 'received' })}><Pill size={15} />View Medicine History</button>
            </div>
            <div className="patient-table">
              {isDashboardLoading ? (
                <div className="patient-empty-state">
                  <Loader2 className="cho-map-spin" size={16} />
                  Loading medicine history...
                </div>
              ) : visibleMedicineHistory.length > 0 ? visibleMedicineHistory.map((record) => (
                <div className="patient-table-row" key={record.backendId}>
                  <div>
                    <strong>{record.medicineName}</strong>
                    <span>
                      {record.quantity} issued
                      {record.instructions ? ` | ${record.instructions}` : ''}
                    </span>
                    <time>{formatShortDate(record.distributedAt)}</time>
                  </div>
                  <StatusBadge status="Released" />
                </div>
              )) : (
                <div className="patient-empty-state">Your distributed medicines will appear here.</div>
              )}
            </div>
          </article>
        </section>
          </>
        )}
      </main>
      {diseaseAlertNotification && <DiseaseAlertDialog notification={diseaseAlertNotification} onClose={() => setDiseaseAlertNotification(null)} />}
    </div>
  )
}

export default PatientReferral
