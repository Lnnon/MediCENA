import { useState } from 'react'
import { Activity, CalendarDays, CheckCircle2, FileText, HeartPulse, Hospital, Pill, Sparkles, UserRound } from 'lucide-react'
import PatientNavbar from '../../components/users/patients/PatientNavbar'
import PatientCurrentReferral from '../../components/users/patients/PatientCurrentReferral'
import { PastReferralsPreview, MedicineRequestsPreview, NotificationsPreview } from './PatientListPreviews'
import PatientSettingsPreview from './PatientSettingsPreview'
import PatientFirstLoginPassword from '../../components/users/patients/PatientFirstLoginPassword'
import ProfilePage from '../../components/users/shared/ProfilePage'
import StatusBadge from '../../components/users/shared/StatusBadge'
import { demoUser, demoNotifications } from './previewData'
import '../../components/users/patients/PatientStyle.css'
import '../../components/users/patients/PatientLayout.css'
import '../../components/users/patients/PatientPagesUI.css'

const screens = [['dashboard', 'Dashboard'], ['currentReferral', 'Current Referral'], ['pastReferral', 'Past Referrals'], ['medicineRequest', 'Request Medicine'], ['notifications', 'Notifications'], ['profile', 'Profile'], ['settings', 'Account Settings'], ['firstLogin', 'First Sign-in']]

function PatientDashboardPreview({ onNavigate, user }) {
  return <>
    <div className="patient-page-heading"><div><span>Patient Portal</span><h1>Dashboard</h1><p>Your referrals, medicine requests, and account details at a glance.</p></div><div className="patient-date-card"><CalendarDays size={17} /><span>Tuesday, Dec 01, 2026</span></div></div>
    <section className="patient-preview-summary" aria-label="Patient information and quick actions">
      <span className="patient-preview-avatar"><UserRound size={30} /></span>
      <div className="patient-preview-summary-name"><span>PATIENT INFORMATION</span><h2>{user.first_name} {user.last_name}</h2><p>MF-900001 <i /> IBABANG IYAM</p></div>
      <div className="patient-preview-summary-center"><Hospital size={19} /><div><span>Assigned health center</span><strong>Ibabang Iyam BHC</strong></div></div>
      <div className="patient-preview-summary-actions"><button type="button" onClick={() => onNavigate('profile')}>View Profile</button><button type="button" onClick={() => onNavigate('medicineRequest')}><Pill size={16} />Request Medicine</button></div>
    </section>
    <section className="patient-stats-grid">{[[HeartPulse, 'Active Referral', 1, 'Accepted by the City Health Office'], [Activity, 'Status Updates', 3, 'Latest updates to your care'], [FileText, 'Records', 4, 'Referrals and medicine distributions']].map(([Icon, label, count, detail]) => <article className="patient-stat-card" key={label}><div className="patient-stat-icon"><Icon size={23} /></div><span>{label}<small>{detail}</small></span><strong>{count}</strong></article>)}</section>
    <section className="patient-preview-dashboard-grid">
      <article className="patient-panel"><div className="patient-panel-heading"><div><span>Referrals</span><h2>Referral Timeline</h2></div><button type="button" className="patient-preview-text-action" onClick={() => onNavigate('currentReferral')}>Current referral</button></div><div className="patient-table">{[['REF-900001', 'GENERAL CONSULTATION', 'Nov 30, 2026', 'Accepted'], ['REF-900002', 'GENERAL CONSULTATION', 'Oct 15, 2026', 'Completed'], ['REF-900003', 'FOLLOW-UP CONSULTATION', 'Sep 08, 2026', 'Completed']].map(([code, reason, date, status]) => <div className="patient-table-row" key={code}><span className="patient-preview-record-icon"><FileText size={20} /></span><div><strong>CITY HEALTH OFFICE</strong><span>{code} · {reason}</span><time>{date}</time></div><StatusBadge status={status} /></div>)}</div><div className="patient-preview-panel-footer"><span>3 referral records</span><button className="patient-preview-text-action" type="button" onClick={() => onNavigate('pastReferral')}>View past referrals</button></div></article>
      <article className="patient-panel"><div className="patient-panel-heading"><div><span>Medicine</span><h2>Distribution History</h2></div><Pill size={20} /></div><div className="patient-preview-distribution"><span className="patient-preview-medicine-icon"><Pill size={26} /></span><div><strong>PARACETAMOL</strong><p>Tablet · 500 mg</p></div><StatusBadge status="Released" /></div><dl className="patient-preview-distribution-details"><div><dt>Quantity received</dt><dd>6 units</dd></div><div><dt>Date released</dt><dd>Oct 15, 2026</dd></div><div><dt>Released by</dt><dd>Ibabang Iyam Barangay Health Center</dd></div></dl><p className="patient-preview-care-note"><CheckCircle2 size={16} />Follow the instructions on your prescription.</p><div className="patient-preview-panel-footer"><span>1 medicine record</span><button className="patient-preview-text-action" type="button" onClick={() => onNavigate('medicineRequest')}>View medicine requests</button></div></article>
    </section>
  </>
}

export default function PatientPortalPreview() {
  const [page, setPage] = useState(() => { const requested = new URLSearchParams(window.location.search).get('screen'); return screens.some(([key]) => key === requested) ? requested : 'dashboard' })
  const [user, setUser] = useState(demoUser)
  const [notices, setNotices] = useState(demoNotifications)
  const navigate = next => { setPage(next); window.history.replaceState(null,'',`${window.location.pathname}?screen=${next}`); window.scrollTo({ top: 0, behavior: 'instant' }) }
  const openNotice = notice => { setNotices(items => items.map(n => n.id === notice.id ? { ...n, read: true } : n)); navigate(notice.targetPage === 'profile' ? 'profile' : notice.targetPage || 'notifications') }
  return <div className="patient-polish-preview app">
    <div className="patient-preview-toolbar"><span><Sparkles size={15} /><strong>Patient account</strong><b>LAYOUT PREVIEW</b></span><div><small>Sample data · Preview only · Not applied</small><select aria-label="Explore preview screen" value={page} onChange={e => navigate(e.target.value)}>{screens.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></div></div>
    {page === 'firstLogin' ? <PatientFirstLoginPassword onComplete={() => navigate('dashboard')} onLogout={() => navigate('dashboard')} /> : <div className="patient-shell patient-workspace medical-workspace">
      <PatientNavbar sidebarOpen activePage={page} currentUser={user} notifications={notices} unreadCount={notices.filter(n => !n.read).length} onOpenDashboard={() => navigate('dashboard')} onOpenCurrentReferral={() => navigate('currentReferral')} onOpenPastReferral={() => navigate('pastReferral')} onOpenMedicineRequest={() => navigate('medicineRequest')} onOpenProfile={() => navigate('profile')} onOpenSettings={() => navigate('settings')} onNotificationOpen={openNotice} onViewAllNotifications={() => navigate('notifications')} onMarkAllRead={() => setNotices(items => items.map(n => ({ ...n, read: true })))} onLogout={() => navigate('dashboard')} />
      <main id="patient-dashboard" className="patient-main" data-preview-page={page}>
        {page === 'dashboard' && <PatientDashboardPreview user={user} onNavigate={navigate} />}
        {page === 'currentReferral' && <PatientCurrentReferral />}
        {page === 'pastReferral' && <PastReferralsPreview />}
        {page === 'medicineRequest' && <MedicineRequestsPreview />}
        {page === 'notifications' && <NotificationsPreview notifications={notices} onOpen={openNotice} onMarkAllRead={() => setNotices(items => items.map(n => ({ ...n, read: true })))} />}
        {page === 'profile' && <div className="cho-profile-styled"><ProfilePage roleLabel="Patient" onProfileUpdated={setUser} /></div>}
        {page === 'settings' && <PatientSettingsPreview />}
      </main>
    </div>}
  </div>
}
