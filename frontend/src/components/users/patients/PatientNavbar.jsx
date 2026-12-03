import {
  ChevronDown,
  X,
  FileText,
  LayoutDashboard,
  Menu,
  Pill,
  Send,
} from 'lucide-react'
import { useState } from 'react'
import logo from '../../../assets/logo.png'
import HeaderSearch from '../shared/HeaderSearch'
import useSidebarNavigation from '../shared/useSidebarNavigation'
import { WorkspaceAccountMenu } from '../shared/WorkspaceHeaderControls'
import WorkspaceNotifications from '../shared/WorkspaceNotifications'
import CompactNavigation from '../shared/CompactNavigation'

const navItems = [
  { label: 'Dashboard', icon: LayoutDashboard, page: 'dashboard' },
  {
    label: 'Referral',
    icon: Send,
    children: [
      { label: 'Current Referral', icon: Send, href: '#current-referral', page: 'currentReferral' },
      { label: 'Past Referral', icon: FileText, href: '#past-referral', page: 'pastReferral' },
    ],
  },
  { label: 'Medicine', icon: Pill, page: 'medicineRequest' },
]

function PatientNavbar({
  sidebarOpen = true,
  onSidebarOpenChange,
  activePage = 'dashboard',
  currentUser,
  notifications = [],
  unreadCount = 0,
  onLogout,
  onOpenDashboard,
  onOpenCurrentReferral,
  onOpenPastReferral,
  onOpenMedicineRequest,
  onOpenProfile,
  onOpenSettings,
  onNotificationOpen,
  onViewAllNotifications = () => {},
  onMarkAllRead,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const { getCurrentChild, isGroupExpanded, setGroupExpanded, setSelectedShortcut } = useSidebarNavigation(activePage)
  const closeMenu = () => setIsMenuOpen(false)
  const patientName = [currentUser?.first_name, currentUser?.last_name].filter(Boolean).join(' ') || currentUser?.username || 'Patient'
  return (
    <header className="patient-header">
      <div className="patient-topnav">
        <a
          className="patient-brand"
          href="#patient-dashboard"
          aria-label="MediFLOW Patient Dashboard"
          onClick={(event) => {
            event.preventDefault()
            onOpenDashboard()
            closeMenu()
          }}
        >
          <img src={logo} alt="" />
          <span className="workspace-role-label">Patient</span>
        </a>

        <HeaderSearch role="patient"
          pages={[
            { label: 'Dashboard', onSelect: onOpenDashboard },
            { label: 'Current Referral', onSelect: onOpenCurrentReferral },
            { label: 'Past Referral', onSelect: onOpenPastReferral },
            { label: 'Request Medicine', onSelect: onOpenMedicineRequest },
            { label: 'Profile', onSelect: onOpenProfile },
            { label: 'Settings', onSelect: onOpenSettings, keywords: 'change password active login status account' },
            { label: 'Notifications', onSelect: onViewAllNotifications },
          ]} />
        <WorkspaceNotifications notifications={notifications} unreadCount={unreadCount}
          onNotificationOpen={onNotificationOpen} onViewAllNotifications={onViewAllNotifications} onMarkAllRead={onMarkAllRead} />

        <WorkspaceAccountMenu name={patientName} activePage={activePage} onProfile={onOpenProfile} onSettings={onOpenSettings} onLogout={onLogout} />
      </div>

      <nav id="patient-sidebar" className="patient-navbar" aria-label="Patient navigation"
      >
        <button
          className="patient-menu-button"
          type="button"
          aria-expanded={isMenuOpen}
          aria-controls="patient-navigation"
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

        <ul className={`patient-nav-list ${isMenuOpen ? 'is-open' : ''}`} id="patient-navigation">
          <li className="mobile-sidebar-header">
            <span>Menu</span>
            <button type="button" aria-label="Close menu" onClick={() => setIsMenuOpen(false)}>
              <X size={18} />
            </button>
          </li>
          {navItems.map((item) => {
            const Icon = item.icon
            const currentChild = getCurrentChild(item.children)
            const isExpanded = sidebarOpen && isGroupExpanded(item.label, currentChild)
            return (
              <li
                className={item.children ? 'has-dropdown' : ''}
                key={item.label}
                aria-current={!item.children && item.page === activePage ? 'page' : undefined}
                data-current-section={currentChild ? '' : undefined}
              >
                {!item.children ? (
                  <button type="button" title={item.label} onClick={() => {
                    const openPage = { dashboard: onOpenDashboard, medicineRequest: onOpenMedicineRequest }[item.page]
                    openPage?.()
                    closeMenu()
                  }}>
                    <Icon size={16} />
                    <span className="sidebar-item-label">{item.label}</span>
                  </button>
                ) : (
                  <button type="button" title={item.label} aria-expanded={isExpanded} aria-controls={`patient-group-${item.label}`} onClick={() => {
                    if (!sidebarOpen) onSidebarOpenChange(true)
                    setGroupExpanded(item.label, !isExpanded)
                  }}>
                    <Icon size={16} />
                    <span className="sidebar-item-label">{item.label}</span>
                    {item.children && <ChevronDown className="nav-chevron" size={14} />}
                  </button>
                )}

                {item.children && (
                  <ul className="patient-dropdown" id={`patient-group-${item.label}`} hidden={!isExpanded}>
                    {item.children.map((child) => {
                      const ChildIcon = child.icon
                      return (
                        <li key={child.label} aria-current={child === currentChild ? 'page' : undefined}>
                          {child.label === 'Current Referral' ? (
                            <button type="button" onClick={() => { onOpenCurrentReferral(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Past Referral' ? (
                            <button type="button" onClick={() => { onOpenPastReferral(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Change Password' || child.label === 'Change Active Status' ? (
                            <button type="button" onClick={() => {
                              setSelectedShortcut(child.label)
                              onOpenSettings()
                              closeMenu()
                            }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : (
                            <a href={child.href}>
                              <ChildIcon size={15} />
                              {child.label}
                            </a>
                          )}
                        </li>
                      )
                    })}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      </nav>
      <CompactNavigation role="patient" activePage={activePage} sections={navItems} userName={patientName} onLogout={onLogout}
        onNavigate={(page, label) => {
          setSelectedShortcut(label)
          const actions = { dashboard: onOpenDashboard, currentReferral: onOpenCurrentReferral, pastReferral: onOpenPastReferral,
            medicineRequest: onOpenMedicineRequest, profile: onOpenProfile, settings: onOpenSettings, notifications: onViewAllNotifications }
          actions[page]?.()
        }} />
    </header>
  )
}

export default PatientNavbar
