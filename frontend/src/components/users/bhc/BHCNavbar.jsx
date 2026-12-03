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
  PackagePlus,
  PackageCheck,
  Send,
  Users,
} from 'lucide-react'
import { useState } from 'react'
import logo from '../../../assets/logo.png'
import HeaderSearch from '../shared/HeaderSearch'
import useSidebarNavigation from '../shared/useSidebarNavigation'
import { WorkspaceAccountMenu } from '../shared/WorkspaceHeaderControls'
import WorkspaceNotifications from '../shared/WorkspaceNotifications'
import CompactNavigation from '../shared/CompactNavigation'

const navItems = [
  {
    label: 'Dashboard',
    icon: LayoutDashboard,
    page: 'dashboard',
  },
  {
    label: 'Patients',
    icon: Users,
    children: [
      { label: 'List of Patients', icon: ClipboardList, href: '#patients-list', page: 'patients' },
      { label: 'Track Patients', icon: Activity, href: '#track-patients', page: 'trackPatients' },
    ],
  },
  {
    label: 'Referral',
    icon: Send,
    page: 'referred',
  },
  {
    label: 'Medicine',
    icon: Boxes,
    children: [
      { label: 'Inventory', icon: Boxes, href: '#medicine-inventory', page: 'inventory' },
      { label: 'Request', icon: PackagePlus, href: '#medicine-request', page: 'medicineRequests' },
      { label: 'Distribution', icon: PackageCheck, href: '#medicine-distribution', page: 'medicineDistribution' },
    ],
  },
  {
    label: 'Monitoring',
    icon: BarChart3,
    children: [
      { label: 'HealthMap', icon: Map, href: '#healthmap', page: 'healthMap' },
      { label: 'Analytics', icon: BarChart3, href: '#analytics', page: 'analytics' },
      { label: 'Reports', icon: FileText, href: '#reports', page: 'reports' },
    ],
  },
]

function BHCNavbar({
  activePage,
  currentUserName,
  notifications = [],
  unreadCount = 0,
  onOpenDashboard,
  onOpenPatients,
  onOpenTrackPatients,
  onOpenReferred,
  onOpenInventory,
  onOpenMedicineDistribution,
  onOpenMedicineRequests,
  onOpenHealthMap,
  onOpenAnalytics,
  onOpenReports,
  onOpenProfile,
  onOpenSettings,
  onLogout,
  onNotificationOpen,
  onViewAllNotifications = () => {},
  onMarkAllRead,
}) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const { getCurrentChild, isGroupExpanded, setGroupExpanded, setSelectedShortcut } = useSidebarNavigation(activePage)
  const closeMenu = () => setIsMenuOpen(false)

  return (
    <header className="bhc-header">
      <div className="bhc-topnav">
        <button className="bhc-brand" type="button" aria-label="MediFLOW BHC Dashboard" onClick={onOpenDashboard}>
          <img src={logo} alt="" />
          <span className="workspace-role-label">BHC</span>
        </button>

        <HeaderSearch role="bhc"
          pages={[
            { label: 'Dashboard', onSelect: onOpenDashboard },
            { label: 'List of Patients', onSelect: onOpenPatients, keywords: 'patient list registration' },
            { label: 'Track Patients', onSelect: onOpenTrackPatients },
            { label: 'Medicine Inventory', onSelect: onOpenInventory },
            { label: 'Referred Patients', onSelect: onOpenReferred },
            { label: 'Medicine Distribution', onSelect: onOpenMedicineDistribution, keywords: 'patient medicine requests dispensing prescriptions CHO pharmacy' },
            { label: 'Medicine Requests', onSelect: onOpenMedicineRequests, keywords: 'supply requests stock delivery replenishment' },
            { label: 'HealthMap', onSelect: onOpenHealthMap, keywords: 'health map gis disease purok barangay' },
            { label: 'Analytics', onSelect: onOpenAnalytics, keywords: 'outbreak disease monitoring' },
            { label: 'Reports', onSelect: onOpenReports, keywords: 'generate export csv print' },
            { label: 'Profile', onSelect: onOpenProfile },
            { label: 'Settings', onSelect: onOpenSettings, keywords: 'change password active login status account' },
            { label: 'Notifications', onSelect: onViewAllNotifications },
          ]} />
        <WorkspaceNotifications notifications={notifications} unreadCount={unreadCount}
          onNotificationOpen={onNotificationOpen} onViewAllNotifications={onViewAllNotifications} onMarkAllRead={onMarkAllRead} />

        <WorkspaceAccountMenu name={currentUserName} activePage={activePage} onProfile={onOpenProfile} onSettings={onOpenSettings} onLogout={onLogout} />
      </div>

      <nav className="bhc-navbar" aria-label="BHC navigation">
        <button
          className="bhc-menu-button"
          type="button"
          aria-expanded={isMenuOpen}
          aria-controls="bhc-navigation"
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

        <ul className={`bhc-nav-list ${isMenuOpen ? 'is-open' : ''}`} id="bhc-navigation">
          <li className="mobile-sidebar-header">
            <span>Menu</span>
            <button type="button" aria-label="Close menu" onClick={() => setIsMenuOpen(false)}>
              <X size={18} />
            </button>
          </li>
          {navItems.map((item) => {
            const Icon = item.icon
            const currentChild = getCurrentChild(item.children)
            const isExpanded = isGroupExpanded(item.label, currentChild)
            return (
              <li
                className={item.children ? 'has-dropdown' : ''}
                key={item.label}
                aria-current={!item.children && item.page === activePage ? 'page' : undefined}
                data-current-section={currentChild ? '' : undefined}
              >
                {!item.children ? (
                  <button type="button" onClick={() => {
                    const openPage = { dashboard: onOpenDashboard, referred: onOpenReferred }[item.page]
                    openPage?.()
                    closeMenu()
                  }}>
                    <Icon size={16} aria-hidden="true" />
                    <span className="medical-nav-label">{item.label}</span>
                  </button>
                ) : (
                  <button type="button" aria-expanded={isExpanded} aria-controls={`bhc-group-${item.label.replaceAll(' ', '-')}`} onClick={() => setGroupExpanded(item.label, !isExpanded)}>
                    <Icon size={16} aria-label={item.label} />
                    <span className="medical-nav-label">{item.label}</span>
                    {item.children && <ChevronDown className="nav-chevron" size={14} />}
                  </button>
                )}

                {item.children && (
                  <ul className="bhc-dropdown" id={`bhc-group-${item.label.replaceAll(' ', '-')}`} hidden={!isExpanded}>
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
                          ) : child.label === 'Inventory' ? (
                            <button type="button" onClick={() => { onOpenInventory(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.page === 'medicineDistribution' ? (
                            <button type="button" onClick={() => { onOpenMedicineDistribution(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.page === 'medicineRequests' ? (
                            <button type="button" onClick={() => { onOpenMedicineRequests(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
                          ) : child.label === 'HealthMap' ? (
                            <button type="button" onClick={() => { onOpenHealthMap(); closeMenu() }}>
                              <ChildIcon size={15} />
                              {child.label}
                            </button>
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
                          ) : child.label === 'Change Password' || child.label === 'Change Login Status' ? (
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
      <CompactNavigation role="bhc" activePage={activePage} userName={currentUserName} onLogout={onLogout}
        sections={navItems}
        onNavigate={(page, label) => {
          setSelectedShortcut(label)
          const actions = { dashboard: onOpenDashboard, patients: onOpenPatients, trackPatients: onOpenTrackPatients,
            referred: onOpenReferred, inventory: onOpenInventory, medicineDistribution: onOpenMedicineDistribution,
            medicineRequests: onOpenMedicineRequests,
            healthMap: onOpenHealthMap, analytics: onOpenAnalytics, reports: onOpenReports, profile: onOpenProfile,
            settings: onOpenSettings, notifications: onViewAllNotifications }
          actions[page]?.()
        }} />
    </header>
  )
}

export default BHCNavbar
