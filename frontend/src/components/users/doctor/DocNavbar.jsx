import {
  CalendarCheck,
  X,
  LayoutDashboard,
  Menu,
  Send,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import logo from '../../../assets/logo.png'
import HeaderSearch from '../shared/HeaderSearch'
import { WorkspaceAccountMenu } from '../shared/WorkspaceHeaderControls'
import WorkspaceNotifications from '../shared/WorkspaceNotifications'
import CompactNavigation from '../shared/CompactNavigation'

const navItems = [
  { label: 'Dashboard', icon: LayoutDashboard, page: 'dashboard' },
  { label: 'Patient', icon: Users, page: 'patients' },
  { label: 'Referral', icon: Send, page: 'referrals' },
  { label: 'Consultation', icon: CalendarCheck, page: 'consultation' },
]

function DocNavbar({
  activePage,
  currentUser,
  onLogout,
  onOpenDashboard,
  onOpenPatients,
  onOpenReferrals,
  onOpenConsultation,
  onOpenProfile,
  onOpenSettings,
  referralNewCount = 0,
  notifications = [],
  unreadCount = 0,
  onNotificationOpen = () => {},
  onViewAllNotifications = () => {},
  onMarkAllRead,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const closeMenu = () => setIsMenuOpen(false)
  const navigate = (page) => {
    const actions = { dashboard: onOpenDashboard, patients: onOpenPatients, referrals: onOpenReferrals,
      consultation: onOpenConsultation, profile: onOpenProfile, settings: onOpenSettings, notifications: onViewAllNotifications }
    actions[page]?.()
    closeMenu()
  }
  const doctorName = [currentUser?.first_name, currentUser?.last_name].filter(Boolean).join(' ') || currentUser?.username || 'Doctor'

  return (
    <header className="doc-header">
      <div className="doc-topnav">
        <button className="doc-brand" type="button" aria-label="MediFLOW Doctor Dashboard" onClick={onOpenDashboard}>
          <img src={logo} alt="" />
          <span className="workspace-role-label">Doctor</span>
        </button>

        <HeaderSearch role="doctor"
          pages={[
            { label: 'Dashboard', onSelect: onOpenDashboard },
            { label: 'Patient List', onSelect: onOpenPatients },
            { label: 'Referrals', onSelect: onOpenReferrals },
            { label: 'Consultation', onSelect: onOpenConsultation },
            { label: 'Profile', onSelect: onOpenProfile },
            { label: 'Settings', onSelect: onOpenSettings, keywords: 'change password active login status account' },
            { label: 'Notifications', onSelect: onViewAllNotifications },
          ]} />
        <WorkspaceNotifications notifications={notifications} unreadCount={unreadCount}
          onNotificationOpen={onNotificationOpen} onViewAllNotifications={onViewAllNotifications} onMarkAllRead={onMarkAllRead} />

        <WorkspaceAccountMenu name={doctorName} activePage={activePage} onProfile={onOpenProfile} onSettings={onOpenSettings} onLogout={onLogout} />
      </div>

      <nav className="doc-navbar" aria-label="Doctor navigation">
        <button
          className="doc-menu-button"
          type="button"
          aria-expanded={isMenuOpen}
          aria-controls="doctor-navigation"
          onClick={() => setIsMenuOpen((current) => !current)}
        >
          <Menu size={18} />
          Menu
        </button>
        <button
          className={`mobile-nav-backdrop ${isMenuOpen ? 'is-open' : ''}`}
          type="button"
          aria-label="Close navigation menu"
          onClick={() => setIsMenuOpen(false)}
        />

        <ul className={`doc-nav-list ${isMenuOpen ? 'is-open' : ''}`} id="doctor-navigation">
          <li className="mobile-sidebar-header">
            <span>Menu</span>
            <button type="button" aria-label="Close menu" onClick={() => setIsMenuOpen(false)}>
              <X size={18} />
            </button>
          </li>
          {navItems.map((item) => {
            const Icon = item.icon
            return (
              <li key={item.label} aria-current={item.page === activePage ? 'page' : undefined}>
                <button type="button" onClick={() => navigate(item.page)}>
                  <Icon size={16} aria-hidden="true" />
                  <span className="medical-nav-label">{item.label}</span>
                  {item.page === 'referrals' && referralNewCount > 0 && (
                    <span className="doc-nav-badge">{referralNewCount} New</span>
                  )}
                </button>
              </li>
            )
          })}
        </ul>
      </nav>
      <CompactNavigation role="doctor" activePage={activePage} sections={navItems} userName={doctorName} onLogout={onLogout}
        onNavigate={navigate} />
    </header>
  )
}

export default DocNavbar


