import useDepartmentOverview from '../shared/useDepartmentOverview'
import '../shared/MedicalWorkspace.css'
import { useCallback, useMemo, useState } from 'react'
import { ClipboardPlus, Stethoscope } from 'lucide-react'
import { getStoredUser, getUserDisplayName } from '../../../services/authUser'
import { fetchPatients } from '../../../services/patients'
import { fetchReferrals, isActiveWalkIn } from '../../../services/referrals'
import { fetchNotifications, markNotificationRead, markNotificationsRead } from '../../../services/notifications'
import CHOIncomingReferrals from '../cho/CHOIncomingReferrals'
import CHOPatientList from '../cho/CHOPatientList'
import CHOSettings from '../cho/CHOSettings'
import ProfilePage from '../shared/ProfilePage'
import NotificationsPage from '../shared/NotificationsPage'
import { usePageNavigation } from '../shared/pageNavigation'
import ReportsPage from '../shared/ReportsPage'
import OPDReferralManagement from './OPDReferralManagement'
import OPDWalkInDialog from './OPDWalkInDialog'
import OPDNavbar from './OPDNavbar'
import CompactDashboardHero from '../shared/CompactDashboardHero'
import RoleOverview from '../shared/RoleOverview'
import '../cho/CHOStyle.css'
import './OPDStyle.css'
import '../shared/DepartmentWorkspaceUI.css'
import './OPDWorkspaceUI.css'
import './OPDReferralUI.css'
import './OPDMedicalForms.css'
import './OPDPageLayout.css'

const validPages = ['dashboard', 'patients', 'incoming', 'referrals', 'reports', 'profile', 'settings', 'notifications']

function OPDDashboard({ onLogout }) {
  const [page, setPage] = usePageNavigation('dashboard', { role: 'opd' })
  const [walkInPatient, setWalkInPatient] = useState(null)
  const title = 'Outpatient Department'
  const load = useCallback(async () => {
    const [patients, referrals, notices] = await Promise.all([
      fetchPatients(), fetchReferrals(), fetchNotifications(),
    ])
    return { data: { patients, referrals }, notices }
  }, [])

  const { data, setData, notifications, setNotifications, error, loading, refreshAfterSave } = useDepartmentOverview(load, { patients: [], referrals: [] })
  const activeWalkIns = useMemo(() => new Map(
    data.referrals.filter(isActiveWalkIn).map((visit) => [visit.patientId, visit]),
  ), [data.referrals])

  const updatePatientList = (patient) => {
    setData((current) => ({
      ...current,
      patients: [patient, ...current.patients.filter((item) => item.id !== patient.id)],
    }))
    void refreshAfterSave()
  }

  const updateWalkIn = (visit) => {
    setData((current) => ({
      ...current,
      referrals: [visit, ...current.referrals.filter((item) => item.id !== visit.id)],
    }))
    void refreshAfterSave()
  }

  const renderWalkInAction = (patient) => {
    const active = activeWalkIns.has(patient.id)
    const Icon = active ? Stethoscope : ClipboardPlus
    return <button type="button" aria-haspopup="dialog" className="opd-patient-visit-button" onClick={() => setWalkInPatient(patient)}>
      <Icon aria-hidden="true" />{active ? 'View Visit' : 'Start Walk-in'}
    </button>
  }

  const markAllRead = async () => {
    const readIds = await markNotificationsRead(notifications)
    setNotifications((current) => current.map((item) => readIds.has(item.id) ? { ...item, read: true } : item))
    await refreshAfterSave()
  }

  const openNotification = async (notification) => {
    await markNotificationRead(notification.id).catch(() => null)
    setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read: true } : item))
    const target = ['referred', 'trackPatients'].includes(notification.targetPage) ? 'referrals' : notification.targetPage
    setPage(validPages.includes(target) ? target : 'dashboard')
  }
  return <div className="medical-workspace cho-shell role-dashboard opd-shell">
    <OPDNavbar
      page={page}
      onNavigate={(target) => setPage(validPages.includes(target) ? target : 'dashboard')}
      onLogout={onLogout}
      currentUserName={getUserDisplayName(getStoredUser())}
      notifications={notifications}
      onNotificationOpen={openNotification}
      onMarkAllRead={markAllRead}
    />
    <main className={`cho-main ${page !== 'dashboard' ? 'opd-content-page' : ''} ${['incoming', 'referrals'].includes(page) ? 'opd-referral-ui' : ''} ${page === 'patients' ? 'cho-patients-main' : ''}`}>
      {page === 'dashboard' && <CompactDashboardHero role="opd" onNavigate={setPage} />}
      {error && <p className="patient-alert" role="alert">{error}</p>}
      {page === 'incoming' ? <CHOIncomingReferrals onReferralAccepted={refreshAfterSave} />
        : page === 'referrals' ? <OPDReferralManagement referrals={data.referrals} onSaved={refreshAfterSave} />
        : page === 'patients' ? <CHOPatientList role="opd" patients={data.patients} referrals={data.referrals} loading={loading}
            onPatientSaved={updatePatientList} renderPatientActions={renderWalkInAction} />
        : page === 'reports' ? <ReportsPage role="opd" />
        : page === 'profile' ? <ProfilePage roleLabel={title} />
        : page === 'settings' ? <CHOSettings />
        : page === 'notifications' ? <NotificationsPage notifications={notifications} onNotificationOpen={openNotification} onMarkAllRead={markAllRead} />
        : <RoleOverview role="opd" data={data} loading={loading} onNavigate={setPage} />}
      {walkInPatient && <OPDWalkInDialog patient={walkInPatient} initialVisit={activeWalkIns.get(walkInPatient.id)} onSaved={updateWalkIn}
        onClose={() => setWalkInPatient(null)} />}
    </main>
  </div>
}

export default OPDDashboard
