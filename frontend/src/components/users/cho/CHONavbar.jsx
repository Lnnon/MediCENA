import {
  Activity,
  BarChart3,
  Boxes,
  ChevronDown,
  X,
  ClipboardList,
  FileText,
  LayoutDashboard,
  Map,
  Menu,
  PackageCheck,
  Send,
  Truck,
  UserCheck,
  UserCog,
  Users,
  Wifi,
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
    label: 'Patient',
    icon: Users,
    children: [
      { label: 'List of Patients', icon: ClipboardList, href: '#cho-patients', page: 'patients' },
      { label: 'Track Patients', icon: Activity, href: '#track-patients', page: 'trackPatients' },
    ],
  },
  {
    label: 'Referral',
    icon: Send,
    children: [
      { label: 'Referral Monitoring', icon: Truck, href: '#incoming-referrals', page: 'incoming' },
      { label: 'Doctor Assignments', icon: UserCheck, href: '#referred-patients', page: 'referred' },
    ],
  },
  {
    label: 'Medicine',
    icon: Boxes,
    children: [
      { label: 'Stock', icon: PackageCheck, href: '#medicine-inventory', page: 'distribution' },
      { label: 'Request & Delivery', icon: ClipboardList, href: '#medicine-requests', page: 'medicineRequests' },
      { label: 'Patient Distributions', icon: Truck, href: '#patient-distributions', page: 'patientDistributions' },
    ],
  },
  {
    label: 'Monitoring',
    icon: BarChart3,
    children: [
      { label: 'HealthMap', icon: Map, href: '#healthmap', page: 'healthMap' },
      { label: 'Analytics', icon: BarChart3, href: '#analytics', page: 'analytics' },
      { label: 'Predictive Analytics', icon: Activity, href: '#predictive-analytics', page: 'predictiveAnalytics' },
      { label: 'Reports', icon: FileText, href: '#reports', page: 'reports' },
    ],
  },
  {
    label: 'Staff & Users',
    icon: UserCog,
    children: [
      { label: "Who's Online?", icon: Wifi, href: '#online-users', page: 'onlineUsers' },
      { label: 'Manage Users', icon: Users, href: '#users-list', page: 'manageUsers' },
      { label: 'Personnel Activity', icon: Activity, href: '#personnel-activity', page: 'activity' },
    ],
  },
]

function CHONavbar({
  activePage,
  sidebarOpen = true,
  onSidebarOpenChange,
  onLogout,
  currentUserName,
  notifications = [],
  unreadCount = 0,
  onOpenDashboard,
  onOpenPatients,
  onOpenTrackPatients,
  onOpenIncoming,
  onOpenReferred,
  onOpenMedicineRequests,
  onOpenDistribution,
  onOpenPatientDistributions,
  onOpenHealthMap,
  onOpenAnalytics,
  onOpenPredictiveAnalytics,
  onOpenReports,
  onOpenProfile,
  onOpenOnlineUsers,
  onOpenActivity,
  onOpenManageUsers,
  onOpenSettings,
  onNotificationOpen,
  onViewAllNotifications = () => {},
  onMarkAllRead,
  medicineNewCount = 0,
  referralNewCount = 0,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const { getCurrentChild, isGroupExpanded, setGroupExpanded, setSelectedShortcut } = useSidebarNavigation(activePage)
  const closeMenu = () => setIsMenuOpen(false)

  const getNavBadgeCount = (label) => {
    if (label === 'Medicine Oversight') return medicineNewCount
    if (label === 'Referral Oversight') return referralNewCount
    return 0
  }

  return (
    <header className="cho-header">
      <div className="cho-topnav">
        <button className="cho-brand" type="button" aria-label="MediFLOW CHO Dashboard" onClick={onOpenDashboard}>
          <img src={logo} alt="" />
          <span className="workspace-role-label">CHO</span>
        </button>

        <HeaderSearch role="cho"
          pages={[
            { label: 'List of Patients', onSelect: onOpenPatients, keywords: 'patient list registration' },
            { label: 'Track Patients', onSelect: onOpenTrackPatients },
            { label: 'Referral Monitoring', onSelect: onOpenIncoming },
            { label: 'Medicine Stock', onSelect: onOpenDistribution },
            { label: 'Request & Delivery', onSelect: onOpenMedicineRequests },
            { label: 'Analytics', onSelect: onOpenAnalytics, keywords: 'outbreak disease monitoring' },
            { label: 'HealthMap', onSelect: onOpenHealthMap, keywords: 'health map gis disease purok barangay' },
            { label: 'Reports', onSelect: onOpenReports, keywords: 'generate export csv print' },
            { label: 'Manage Users', onSelect: onOpenManageUsers, keywords: 'verify accounts staff registration applications approval' },
            { label: 'Dashboard', onSelect: onOpenDashboard },
            { label: 'Doctor Assignments', onSelect: onOpenReferred },
            { label: 'Patient Distributions', onSelect: onOpenPatientDistributions },
            { label: 'Predictive Analytics', onSelect: onOpenPredictiveAnalytics },
            { label: 'Online Users', onSelect: onOpenOnlineUsers, keywords: 'who is online' },
            { label: 'Personnel Activity', onSelect: onOpenActivity },
            { label: 'Profile', onSelect: onOpenProfile },
            { label: 'Settings', onSelect: onOpenSettings, keywords: 'change password active login status account' },
            { label: 'Notifications', onSelect: onViewAllNotifications },
          ]} />
        <WorkspaceNotifications notifications={notifications} unreadCount={unreadCount}
          onNotificationOpen={onNotificationOpen} onViewAllNotifications={onViewAllNotifications} onMarkAllRead={onMarkAllRead} />

        <WorkspaceAccountMenu name={currentUserName} activePage={activePage} onProfile={onOpenProfile} onSettings={onOpenSettings} onLogout={onLogout} />
      </div>

      <nav id="cho-sidebar" className="cho-navbar" aria-label="CHO navigation"
      >
        <button
          className="cho-menu-button"
          type="button"
          aria-expanded={isMenuOpen}
          aria-controls="cho-navigation"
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

        <ul className={`cho-nav-list ${isMenuOpen ? 'is-open' : ''}`} id="cho-navigation">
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
            const badgeCount = getNavBadgeCount(item.label)

            return (
              <li
                className={item.children ? 'has-dropdown' : ''}
                key={item.label}
                aria-current={!item.children && item.page === activePage ? 'page' : undefined}
                data-current-section={currentChild ? '' : undefined}
              >
                {item.label === 'Dashboard' ? (
                  <button type="button" title="Dashboard" onClick={() => { onOpenDashboard(); closeMenu() }}>
                    <Icon size={16} />
                    <span className="sidebar-item-label">{item.label}</span>
                  </button>
                ) : (
                  <button type="button" title={item.label} aria-expanded={isExpanded} aria-controls={`cho-group-${item.label.replaceAll(' ', '-')}`} onClick={() => {
                    if (!sidebarOpen) onSidebarOpenChange(true)
                    setGroupExpanded(item.label, !isExpanded)
                  }}>
                    <Icon size={16} />
                    <span className="sidebar-item-label">{item.label}</span>
                    {badgeCount > 0 && (
                      <span className="cho-nav-badge">{badgeCount} New</span>
                    )}
                    {item.children && <ChevronDown className="nav-chevron" size={14} />}
                  </button>
                )}

                {item.children && (
                  <ul className="cho-dropdown" id={`cho-group-${item.label.replaceAll(' ', '-')}`} hidden={!isExpanded}>
                    {item.children.map((child) => {
                      const ChildIcon = child.icon
                      return (
                        <li key={child.label} aria-current={child === currentChild ? 'page' : undefined}>
                          {child.label === 'List of Patients' ? (
                            <button type="button" onClick={() => { onOpenPatients(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Track Patients' ? (
                            <button type="button" onClick={() => { onOpenTrackPatients(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Referral Monitoring' ? (
                            <button type="button" onClick={() => { onOpenIncoming(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Doctor Assignments' ? (
                            <button type="button" onClick={() => { onOpenReferred(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.href === '#medicine-requests' ? (
                            <button type="button" onClick={() => { onOpenMedicineRequests(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.href === '#patient-distributions' ? (
                            <button type="button" onClick={() => { onOpenPatientDistributions(); closeMenu() }}><ChildIcon size={15} />{child.label}</button>
                          ) : child.href === '#medicine-inventory' ? (
                            <button type="button" onClick={() => { onOpenDistribution(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'HealthMap' ? (
                            <button type="button" onClick={() => { onOpenHealthMap(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.href === '#predictive-analytics' ? (
                            <button type="button" onClick={() => { onOpenPredictiveAnalytics(); closeMenu() }}><ChildIcon size={15} />{child.label}</button>
                          ) : child.label === 'Analytics' ? (
                            <button type="button" onClick={() => { onOpenAnalytics(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Reports' ? (
                            <button type="button" onClick={() => { onOpenReports(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === "Who's Online?" ? (
                            <button type="button" onClick={() => { onOpenOnlineUsers(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'Personnel Activity' ? (
                            <button type="button" onClick={() => { onOpenActivity(); closeMenu() }}><ChildIcon size={15} />{child.label}</button>
                          ) : child.label === 'Manage Users' ? (
                            <button type="button" onClick={() => { onOpenManageUsers(); closeMenu() }}>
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
      <CompactNavigation role="cho" activePage={activePage} sections={navItems} userName={currentUserName} onLogout={onLogout}
        onNavigate={(page, label) => {
          setSelectedShortcut(label)
          const actions = { dashboard: onOpenDashboard, patients: onOpenPatients, trackPatients: onOpenTrackPatients,
            incoming: onOpenIncoming, referred: onOpenReferred, medicineRequests: onOpenMedicineRequests,
            distribution: onOpenDistribution, patientDistributions: onOpenPatientDistributions, healthMap: onOpenHealthMap,
            analytics: onOpenAnalytics, predictiveAnalytics: onOpenPredictiveAnalytics, reports: onOpenReports,
            profile: onOpenProfile, onlineUsers: onOpenOnlineUsers, activity: onOpenActivity, manageUsers: onOpenManageUsers,
            settings: onOpenSettings, notifications: onViewAllNotifications }
          actions[page]?.()
        }} />
    </header>
  )
}

export default CHONavbar
