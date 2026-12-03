import { useRef, useState } from 'react'
import {
  Activity, BellRing, Building2, Check, CheckCheck, ChevronDown, ClipboardCheck,
  HeartHandshake, HeartPulse, Hospital, LockKeyhole, Mail, MapPin, MapPinned,
  Menu, Pill, Play, ShieldCheck, Stethoscope, UserRound, Users, X,
} from 'lucide-react'
import logo from '../assets/logo.png'
import carePhoto from '../assets/hero.jpg'
import './LandingPage.css'

const navigation = [['Home', 'home'], ['Services', 'services'], ['How it works', 'how-it-works'], ['Find us', 'find-us']]
const officeAddress = 'City Government Complex, Diversion Road Kanlurang, Lucena City, Quezon'
const officeMapQuery = encodeURIComponent(`City Health Office Lucena ${officeAddress}`)
const officeDirectionsUrl = `https://www.google.com/maps/dir/?api=1&destination=${officeMapQuery}`
const services = [
  { icon: ClipboardCheck, title: 'Patient referrals', text: 'A clearer connection between your barangay health center and the City Health Office.', features: ['Follow referral progress', 'Keep your care team informed'], className: 'referral', label: 'CONNECTED CARE' },
  { icon: Pill, title: 'Medicine coordination', text: 'Bring medicine requests, stock monitoring, and pharmacy coordination into one place.', features: ['Track medicine requests', 'Coordinate with your health center'], className: 'medicine', label: 'EVERYDAY SUPPORT' },
  { icon: MapPinned, title: 'Community health insights', text: 'Help health teams understand reported disease patterns and share local health advisories.', features: ['Explore disease maps and reports', 'Stay informed through advisories'], className: 'insights', label: 'AN INFORMED COMMUNITY' },
]
const workspaces = [
  { id: 'patients', label: 'Patients', icon: UserRound, eyebrow: 'YOUR HEALTH, WITH YOU', title: 'Know what comes next in your care.', text: 'Stay connected to your health center, from your first referral to your next steps.', features: ['Follow your referral status', 'Check your medicine requests', 'Read local health advisories'], cardTitle: 'Your patient workspace', items: [[ClipboardCheck, 'Referral progress', 'Follow each step of your referral'], [Pill, 'Medicine requests', 'See updates from your health team'], [BellRing, 'Health advisories', 'Keep up with local health guidance']] },
  { id: 'bhc', label: 'Barangay health centers', icon: Building2, eyebrow: 'CARE STARTS IN THE COMMUNITY', title: 'Keep your barangay’s care connected.', text: 'A shared workspace for patient registration, referrals, and medicine coordination in your assigned barangay.', features: ['Register and manage patients', 'Send and monitor referrals', 'Manage medicine stocks and requests'], cardTitle: 'Your BHC workspace', items: [[Users, 'Patient records', 'Keep registration details organized'], [ClipboardCheck, 'Outgoing referrals', 'Coordinate the next step in care'], [Pill, 'Medicine inventory', 'Monitor stocks and supply requests']] },
  { id: 'cho', label: 'CHO & care teams', icon: Stethoscope, eyebrow: 'ONE CONNECTED CARE TEAM', title: 'Bring every part of care together.', text: 'Support coordination across the City Health Office, OPD, doctors, and pharmacy with workspaces for each role.', features: ['Review and assign referrals', 'Record consultations and prescriptions', 'Monitor community health reports'], cardTitle: 'Your care team workspace', items: [[Hospital, 'Referral coordination', 'Review and route patient referrals'], [Stethoscope, 'Consultation records', 'Connect clinical notes and prescriptions'], [Activity, 'Community monitoring', 'Review reported cases and trends']] },
]
const steps = [
  { icon: Building2, title: 'Start at your health center', text: 'Authorized barangay health staff register patients and prepare the referral details.' },
  { icon: HeartHandshake, title: 'Connect with the care team', text: 'The receiving team reviews the referral and coordinates the next step in care.' },
  { icon: CheckCheck, title: 'Stay informed along the way', text: 'Patients can follow their referral and medicine request updates in their own workspace.' },
]

function Brand({ onClick }) {
  return <a className="mcp-brand" href="#home" aria-label="MediCENA home" onClick={onClick}>
    <img src={logo} alt="MediCENA" /><span>Community health, connected.</span>
  </a>
}

export default function LandingPage({ onSignIn, preview = false }) {
  const [workspaceId, setWorkspaceId] = useState('patients')
  const [mobileOpen, setMobileOpen] = useState(false)
  const mobileMenu = useRef(null)
  const accessDialog = useRef(null)
  const workspace = workspaces.find((item) => item.id === workspaceId)
  const openAccess = () => {
    if (preview) accessDialog.current.showModal()
    else onSignIn()
  }
  const closeMenu = () => mobileMenu.current.close()

  return <div className="medicena-landing">
    <a className="mcp-skip" href="#main">Skip to content</a>
    {preview && <div className="mcp-preview-note"><span>DESIGN PREVIEW</span><p>A new look for MediCENA</p><span className="mcp-preview-note-end">Concept · November 2026</span></div>}
    <header className="mcp-header">
      <nav className="mcp-container mcp-nav" aria-label="Main navigation">
        <Brand />
        <div className="mcp-nav-links">{navigation.map(([text, id]) => <a href={`#${id}`} key={id}>{text}</a>)}</div>
        <div className="mcp-nav-actions"><button className="mcp-button mcp-button-small" type="button" onClick={openAccess}>Sign in <LockKeyhole size={15} aria-hidden="true" /></button>
          <button type="button" className="mcp-menu-toggle" aria-label="Open navigation" aria-expanded={mobileOpen} onClick={() => { mobileMenu.current.showModal(); setMobileOpen(true) }}><Menu size={23} /></button>
        </div>
      </nav>
    </header>

    <main id="main">
      <section id="home" className="mcp-hero">
        <div className="mcp-container mcp-hero-grid">
          <div className="mcp-hero-copy">
            <p className="mcp-eyebrow"><span /> COMMUNITY HEALTH IN LUCENA CITY</p>
            <h1>Better connected.<br /><em>Better care.</em></h1>
            <p className="mcp-hero-description">Bringing patients, barangay health centers, and the City Health Office closer—through one connected care experience.</p>
            <div className="mcp-hero-buttons"><button type="button" className="mcp-button" onClick={openAccess}>Access MediCENA</button><a className="mcp-button mcp-button-outline" href="#how-it-works"><Play size={16} aria-hidden="true" />See how it works</a></div>
            <div className="mcp-hero-reassurance"><ShieldCheck size={21} aria-hidden="true" /><p>For patients. For health workers.<br /><strong>For our community.</strong></p></div>
          </div>
          <div className="mcp-hero-visual">
            <div className="mcp-image-frame"><img src={carePhoto} alt="A health professional reviewing records beside a laptop and stethoscope" fetchPriority="high" />
              <div className="mcp-photo-label"><span><HeartPulse size={18} aria-hidden="true" /></span><div>Thoughtful care.<strong>Stronger connections.</strong></div></div>
            </div>
            <div className="mcp-location-label"><MapPin size={18} aria-hidden="true" /><div>Rooted in our community<strong>Lucena City, Quezon</strong></div></div>
            <div className="mcp-referral-preview"><div className="mcp-referral-icon"><ClipboardCheck size={24} aria-hidden="true" /></div><div><span>A simpler path to care</span><strong>From your barangay,<br />to your care team.</strong></div><span className="mcp-referral-check"><Check size={17} aria-hidden="true" /></span></div>
            <span className="mcp-visual-cross" aria-hidden="true">+</span>
          </div>
        </div>
      </section>

      <div className="mcp-community-strip"><div className="mcp-container"><p>ONE COMMUNITY.<br /><strong>ONE CONNECTED CARE NETWORK.</strong></p><div><UserRound /><span>Patients & families</span></div><div><Building2 /><span>Barangay health centers</span></div><div><Hospital /><span>City Health Office & care teams</span></div></div></div>

      <section id="services" className="mcp-section mcp-services"><div className="mcp-container">
        <div className="mcp-section-intro"><div><p className="mcp-eyebrow">CARE, MADE MORE CONNECTED</p><h2>The support you need.<br />All in one place.</h2></div><p>Less going back and forth. More clarity for patients and the people who care for them.</p></div>
        <div className="mcp-services-grid">{services.map(({ icon: Icon, ...item }) => <article className={`mcp-service mcp-service-${item.className}`} key={item.title}>
          <div className="mcp-service-top"><span className="mcp-service-icon"><Icon size={26} aria-hidden="true" /></span><span>{item.label}</span></div>
          <h3>{item.title}</h3><p>{item.text}</p><ul>{item.features.map((feature) => <li key={feature}><Check size={16} aria-hidden="true" />{feature}</li>)}</ul>
        </article>)}</div>
      </div></section>

      <section id="workspaces" className="mcp-section mcp-workspaces"><div className="mcp-container">
        <div className="mcp-centered-heading"><p className="mcp-eyebrow">A PLACE FOR EVERYONE</p><h2>Your role. Your workspace.</h2><p>Different roles, working together for the same community.</p></div>
        <div className="mcp-workspace-tabs" role="tablist" aria-label="Explore MediCENA workspaces">{workspaces.map(({ id, label, icon: Icon }) => <button type="button" id={`tab-${id}`} role="tab" aria-selected={workspaceId === id} aria-controls={`panel-${id}`} tabIndex={workspaceId === id ? 0 : -1} key={id} onClick={() => setWorkspaceId(id)} onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const current = workspaces.findIndex((item) => item.id === workspaceId)
          const index = event.key === 'Home' ? 0 : event.key === 'End' ? workspaces.length - 1 : (current + (event.key === 'ArrowRight' ? 1 : -1) + workspaces.length) % workspaces.length
          setWorkspaceId(workspaces[index].id)
          document.getElementById(`tab-${workspaces[index].id}`)?.focus()
        }}><Icon size={19} aria-hidden="true" />{label}</button>)}</div>
        <div className="mcp-workspace-panel" role="tabpanel" id={`panel-${workspace.id}`} aria-labelledby={`tab-${workspace.id}`} tabIndex={0}>
          <div className="mcp-workspace-copy"><p className="mcp-eyebrow">{workspace.eyebrow}</p><h3>{workspace.title}</h3><p>{workspace.text}</p><ul>{workspace.features.map((feature) => <li key={feature}><span><Check size={13} aria-hidden="true" /></span>{feature}</li>)}</ul><button type="button" className="mcp-text-button" onClick={openAccess}>Find your workspace <LockKeyhole size={15} aria-hidden="true" /></button></div>
          <div className="mcp-workspace-illustration"><div className="mcp-workspace-sheet"><div className="mcp-sheet-heading"><span className="mcp-sheet-logo"><HeartPulse size={22} aria-hidden="true" /></span><div><span>MediCENA</span><strong>{workspace.cardTitle}</strong></div><span className="mcp-sheet-avatar"><workspace.icon size={20} aria-hidden="true" /></span></div>
            {workspace.items.map(([Icon, title, text]) => <div className="mcp-sheet-row" key={title}><span><Icon size={21} aria-hidden="true" /></span><div><strong>{title}</strong><p>{text}</p></div><ChevronDown size={15} aria-hidden="true" /></div>)}
            <div className="mcp-sheet-footer"><HeartHandshake size={16} aria-hidden="true" />Connected to your community health team</div>
          </div><span className="mcp-workspace-caption">A look at what your workspace brings together.</span></div>
        </div>
      </div></section>

      <section id="how-it-works" className="mcp-section mcp-how"><div className="mcp-container">
        <div className="mcp-centered-heading"><p className="mcp-eyebrow">FROM FIRST VISIT TO NEXT STEPS</p><h2>A clearer journey to care.</h2><p>MediCENA helps your health team stay connected at every step.</p></div>
        <div className="mcp-steps">{steps.map(({ icon: Icon, title, text }) => <article key={title}><span className="mcp-step-icon"><Icon size={28} aria-hidden="true" /></span><h3>{title}</h3><p>{text}</p></article>)}</div>
      </div></section>

      <section id="find-us" className="mcp-section mcp-location-section" aria-labelledby="mcp-location-title">
        <div className="mcp-container mcp-location-grid">
          <div className="mcp-location-copy">
            <p className="mcp-eyebrow">CLOSER TO YOUR COMMUNITY</p>
            <h2 id="mcp-location-title">Find us in<br />{' '}Lucena City.</h2>
            <p>Connect with the City Health Office for local health services and coordination.</p>
            <div className="mcp-location-contact"><span><MapPin size={21} aria-hidden="true" /></span><div><h3>City Health Office</h3><address>{officeAddress}</address></div></div>
            <div className="mcp-location-contact"><span><Mail size={21} aria-hidden="true" /></span><div><h3>Get in touch</h3><a href="mailto:mediflow.dll@gmail.com">mediflow.dll@gmail.com</a></div></div>
            <a className="mcp-button mcp-button-outline" href={officeDirectionsUrl} target="_blank" rel="noreferrer"><MapPinned size={18} aria-hidden="true" />Get directions</a>
          </div>
          <div className="mcp-location-map">
            <iframe title="Lucena City Health Office location map" src={`https://www.google.com/maps?q=${officeMapQuery}&output=embed`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
            <div className="mcp-map-caption"><span><MapPin size={17} aria-hidden="true" />City Health Office</span><span>Lucena City, Quezon</span></div>
          </div>
        </div>
      </section>

      <section className="mcp-container mcp-cta"><div className="mcp-cta-symbol" aria-hidden="true"><HeartPulse size={44} /></div><div><p className="mcp-eyebrow">CARE STARTS WITH A CONNECTION</p><h2>Your community. Connected.</h2><p>Take the next step with your health team.</p></div><button type="button" className="mcp-button mcp-button-white" onClick={openAccess}>Access MediCENA</button></section>
    </main>

    <footer className="mcp-footer"><div className="mcp-container mcp-footer-main"><div><Brand /><p>Connecting care across<br />Lucena City, Quezon.</p></div><div><h3>Explore</h3><a href="#services">Our services</a><a href="#how-it-works">How it works</a><a href="#find-us">Find the City Health Office</a></div><div><h3>Get connected</h3><button type="button" onClick={openAccess}>Access your workspace</button><a href="mailto:mediflow.dll@gmail.com">Contact support</a><span><MapPin size={15} aria-hidden="true" />Lucena City, Philippines</span></div></div><div className="mcp-container mcp-footer-bottom"><p>© {new Date().getFullYear()} MediCENA. Community health, connected.</p><span>{preview ? 'Landing page design concept' : 'City Health Office · Lucena City'}</span></div></footer>

    <dialog className="mcp-dialog mcp-mobile-dialog" ref={mobileMenu} onClose={() => setMobileOpen(false)} onClick={(event) => { if (event.target === event.currentTarget) closeMenu() }} aria-labelledby="mcp-menu-title"><div className="mcp-dialog-content"><header><h2 id="mcp-menu-title">Explore MediCENA</h2><button type="button" onClick={closeMenu} aria-label="Close navigation"><X size={21} /></button></header><nav aria-label="Mobile navigation">{navigation.map(([text, id]) => <a href={`#${id}`} key={id} onClick={closeMenu}>{text}</a>)}</nav><button type="button" className="mcp-button" onClick={() => { closeMenu(); openAccess() }}>Access MediCENA</button></div></dialog>
    {preview && <dialog className="mcp-dialog mcp-access-dialog" ref={accessDialog} aria-labelledby="mcp-access-title" onClick={(event) => { if (event.target === event.currentTarget) accessDialog.current.close() }}><div className="mcp-dialog-content"><header><span className="mcp-access-icon"><HeartPulse size={27} /></span><button type="button" aria-label="Close workspace access" onClick={() => accessDialog.current.close()}><X size={21} /></button></header><p className="mcp-eyebrow">YOUR COMMUNITY HEALTH WORKSPACE</p><h2 id="mcp-access-title">Welcome to MediCENA.</h2><p>Patients and health staff can continue to the current MediCENA app to use their assigned account.</p><a className="mcp-button" href="/" target="_blank" rel="noreferrer">Open current MediCENA app</a><small>This is a design preview. No account information is collected here.</small></div></dialog>}
  </div>
}
