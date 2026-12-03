import { useEffect, useId, useRef, useState } from 'react'
import { Bell, ChevronRight, ClipboardList, House, LogOut, Menu, Package, Pill, Settings, UserRound, Users, X } from 'lucide-react'

const primaryPages = {
  patient: [
    { page: 'medicineRequest', label: 'Medicine', icon: Pill },
    { page: 'currentReferral', label: 'Referrals', icon: ClipboardList, activePages: ['currentReferral', 'pastReferral'] },
  ],
  bhc: [
    { page: 'medicineDistribution', label: 'Medicine', icon: Pill },
    { page: 'referred', label: 'Referrals', icon: ClipboardList },
  ],
  pharmacist: [
    { page: 'patientMedicineRequests', label: 'Requests', icon: Pill, activePages: ['patientMedicineRequests', 'medicineRequests'] },
    { page: 'inventory', label: 'Stock', icon: Package },
  ],
  opd: [
    { page: 'patients', label: 'Patients', icon: Users },
    { page: 'incoming', label: 'Referrals', icon: ClipboardList, activePages: ['incoming', 'referrals'] },
  ],
  doctor: [{ page: 'referrals', label: 'Consults', icon: ClipboardList, activePages: ['referrals', 'consultation'] }],
  cho: [
    { page: 'incoming', label: 'Referrals', icon: ClipboardList, activePages: ['incoming', 'referred'] },
    { page: 'medicineRequests', label: 'Medicine', icon: Pill, activePages: ['medicineRequests', 'distribution', 'patientDistributions'] },
  ],
}

export default function CompactNavigation({ role, activePage, sections, onNavigate, onLogout, userName }) {
  const dialog = useRef(null)
  const [open, setOpen] = useState(false)
  const id = useId()
  const tabs = [{ page: 'dashboard', label: 'Home', icon: House }, ...primaryPages[role]]
  const moreActive = (role === 'patient' || activePage !== 'settings') && !tabs.some((item) => (item.activePages || [item.page]).includes(activePage))

  useEffect(() => {
    const media = window.matchMedia('(max-width: 1024px), (max-width: 1366px) and (pointer: coarse)')
    const closeOnDesktop = () => { if (!media.matches) dialog.current?.close() }
    media.addEventListener('change', closeOnDesktop)
    return () => media.removeEventListener('change', closeOnDesktop)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => { document.body.style.overflow = previous }
  }, [open])

  const choose = (item) => {
    dialog.current?.close()
    onNavigate(item.page, item.label)
  }

  return <>
    <nav className="compact-bottom-nav" aria-label="Mobile and tablet navigation">
      <div className="compact-bottom-nav-inner">
        {tabs.map(({ page, label, icon: Icon, activePages }) => <button key={page} type="button"
          aria-current={!open && (activePages || [page]).includes(activePage) ? 'page' : undefined}
          onClick={() => choose({ page, label })}>
          <Icon size={21} aria-hidden="true" /><span>{label}</span>
        </button>)}
        <button type="button" aria-expanded={open} aria-controls={id} aria-haspopup="dialog"
          aria-current={!open && moreActive ? 'page' : undefined} onClick={() => {
            dialog.current.showModal()
            setOpen(true)
          }}>
          <Menu size={21} aria-hidden="true" /><span>More</span>
        </button>
      </div>
    </nav>
    <dialog ref={dialog} id={id} className="compact-more-dialog" aria-labelledby={`${id}-title`}
      onClose={() => setOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) dialog.current.close() }}>
      <div className="compact-more-content">
        <header className="compact-more-heading">
          <div><span>MediCENA</span><h2 id={`${id}-title`}>All features</h2></div>
          <button type="button" aria-label="Close all features" onClick={() => dialog.current.close()}><X size={22} /></button>
        </header>
        <nav aria-label="All workspace pages">
          {sections.map((section) => <section key={section.label} className="compact-menu-section">
            {section.children && <h3>{section.label}</h3>}
            {(section.children || [section]).map(({ page, label, icon: Icon }) => <button key={label} type="button"
              aria-current={page === activePage ? 'page' : undefined} onClick={() => choose({ page, label })}>
              <span className="compact-menu-icon"><Icon size={20} aria-hidden="true" /></span>
              <span>{label}</span><ChevronRight size={17} aria-hidden="true" />
            </button>)}
          </section>)}
          <section className="compact-menu-section">
            <h3>Your account{userName ? ` · ${userName}` : ''}</h3>
            {[{ page: 'notifications', label: 'Notifications', icon: Bell }, { page: 'profile', label: 'Profile', icon: UserRound },
              ...(role === 'patient' ? [{ page: 'settings', label: 'Settings', icon: Settings }] : [])].map(({ icon: Icon, ...item }) =>
              <button key={item.page} type="button" aria-current={item.page === activePage ? 'page' : undefined} onClick={() => choose(item)}>
                <span className="compact-menu-icon"><Icon size={20} aria-hidden="true" /></span><span>{item.label}</span><ChevronRight size={17} aria-hidden="true" />
              </button>)}
            <button className="compact-signout" type="button" onClick={() => { dialog.current.close(); onLogout() }}>
              <span className="compact-menu-icon"><LogOut size={20} aria-hidden="true" /></span><span>Sign out</span>
            </button>
          </section>
        </nav>
      </div>
    </dialog>
  </>
}
