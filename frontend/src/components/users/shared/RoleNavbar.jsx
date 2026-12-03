import { useState } from 'react'
import { Boxes, ChevronDown, ClipboardList, FileText, LayoutDashboard, Menu, PackageCheck, Send, Truck, UserCheck, Users, X } from 'lucide-react'
import logo from '../../../assets/logo.png'
import HeaderSearch from './HeaderSearch'
import useSidebarNavigation from './useSidebarNavigation'
import { WorkspaceAccountMenu } from './WorkspaceHeaderControls'
import WorkspaceNotifications from './WorkspaceNotifications'
import CompactNavigation from './CompactNavigation'

const groups = {
  opd: [
    { page: 'patients', label: 'Patient List', icon: Users },
    { label: 'Referral', icon: Send, children: [
      { page: 'incoming', label: 'Incoming', icon: Truck },
      { page: 'referrals', label: 'Manage Referrals', icon: UserCheck },
    ] },
  ],
  pharmacist: [
    { label: 'Medicine', icon: Boxes, children: [
      { page: 'inventory', label: 'Inventory', icon: PackageCheck },
      { page: 'medicineRequests', label: 'List of Requests', icon: ClipboardList },
    ] },
  ],
}

function RoleNavbar({ role, page, onNavigate, onLogout, currentUserName, notifications, onNotificationOpen, onMarkAllRead }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const { getCurrentChild, isGroupExpanded, setGroupExpanded, setSelectedShortcut } = useSidebarNavigation(page)
  const label = role === 'opd' ? 'OPD' : 'Pharmacist'
  const reportLabel = role === 'opd' ? 'Referral Reports' : 'Pharmacy Reports'
  const unread = notifications.filter((item) => !item.read).length
  const navigate = (target) => { onNavigate(target); setMenuOpen(false) }
  const items = [
    ...groups[role],
    { page: 'reports', label: 'Reports', icon: FileText },
  ]
  return <header className="cho-header role-header">
    <div className="cho-topnav">
      <button className="cho-brand" type="button" aria-label={`${label} dashboard`} onClick={() => navigate('dashboard')}><img src={logo} alt="MediFlow" /><span className="workspace-role-label">{label}</span></button>
      <HeaderSearch role={role}
        pages={[
          ...['dashboard', 'profile', 'notifications', 'settings'].map((id) => ({
            label: id[0].toUpperCase() + id.slice(1), onSelect: () => navigate(id),
            keywords: id === 'settings' ? 'change password active login status account' : '',
          })),
          ...items.flatMap((group) => (group.children || [group]).map((child) => ({
            label: child.page === 'reports' ? reportLabel : child.label,
            keywords: group.label, onSelect: () => navigate(child.page),
          }))),
          ...(role === 'pharmacist' ? [{ label: 'Patient Medicine Requests', onSelect: () => navigate('patientMedicineRequests') }] : []),
        ]} />
      <WorkspaceNotifications notifications={notifications} unreadCount={unread} onNotificationOpen={onNotificationOpen}
        onViewAllNotifications={() => navigate('notifications')} onMarkAllRead={onMarkAllRead} />
      <WorkspaceAccountMenu name={currentUserName} activePage={page} onProfile={() => navigate('profile')} onSettings={() => navigate('settings')} onLogout={onLogout} />
    </div>
    <nav className="cho-navbar" aria-label={`${label} navigation`}>
      <button className="cho-menu-button" type="button" aria-expanded={menuOpen} aria-controls={`${role}-navigation`} onClick={() => setMenuOpen((current) => !current)}><Menu size={18} />Menu</button>
      <button className={`mobile-nav-backdrop ${menuOpen ? 'is-open' : ''}`} type="button" aria-label="Close navigation menu" onClick={() => setMenuOpen(false)} />
      <ul className={`cho-nav-list ${menuOpen ? 'is-open' : ''}`} id={`${role}-navigation`}>
        <li className="mobile-sidebar-header"><span>{label} Menu</span><button type="button" aria-label="Close menu" onClick={() => setMenuOpen(false)}><X size={18} /></button></li>
        <li><button aria-current={page === 'dashboard' ? 'page' : undefined} type="button" onClick={() => navigate('dashboard')}><LayoutDashboard size={16} /><span className="medical-nav-label">Dashboard</span></button></li>
        {items.map(({ label: groupLabel, icon: Icon, children, page: targetPage }) => {
          if (!children) {
            return <li key={groupLabel}>
              <button type="button" aria-current={page === targetPage ? 'page' : undefined} onClick={() => navigate(targetPage)}>
                <Icon size={16} aria-hidden="true" /><span className="medical-nav-label">{groupLabel}</span>
              </button>
            </li>
          }
          const badge = groupLabel === 'Referral' ? notifications.filter((item) => !item.read && ['incoming', 'referred', 'referrals'].includes(item.targetPage)).length : groupLabel === 'Medicine' ? notifications.filter((item) => !item.read && item.targetPage === 'medicineRequests').length : 0
          const currentChild = getCurrentChild(children)
          const isExpanded = isGroupExpanded(groupLabel, currentChild)
          const groupId = `${role}-group-${groupLabel.toLowerCase()}`
          return (
            <li className={`has-dropdown ${isExpanded ? 'role-group-open' : ''}`} key={groupLabel} data-current-section={currentChild ? '' : undefined}>
              <button type="button" aria-expanded={isExpanded} aria-controls={groupId} onClick={() => setGroupExpanded(groupLabel, !isExpanded)}>
                <Icon size={16} aria-label={groupLabel} />
                <span className="medical-nav-label">{groupLabel}</span>
                {badge > 0 && <span className="cho-nav-badge">{badge} New</span>}
                <ChevronDown className="nav-chevron" size={14} />
              </button>
              <ul className="cho-dropdown" id={groupId} hidden={!isExpanded}>
                {children.map((child) => {
                  const ChildIcon = child.icon
                  return (
                    <li key={child.label}>
                      <button type="button" aria-current={child === currentChild ? 'page' : undefined} onClick={() => {
                        setSelectedShortcut(child.label)
                        navigate(child.page)
                      }}>
                        <ChildIcon size={15} />{child.label}
                      </button>
                    </li>
                  )
                })}
              </ul>
            </li>
          )
        })}
      </ul>
    </nav>
    <CompactNavigation role={role} activePage={page} userName={currentUserName} onLogout={onLogout}
      sections={[
        { page: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
        ...items.map((section) => role === 'pharmacist' && section.label === 'Medicine' ? { ...section, children: [
          { page: 'patientMedicineRequests', label: 'Patient Medicine Requests', icon: ClipboardList }, ...section.children,
        ] } : section),
      ]}
      onNavigate={(target, shortcut) => { setSelectedShortcut(shortcut); navigate(target) }} />
  </header>
}
export default RoleNavbar
