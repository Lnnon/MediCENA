import { useEffect, useId, useRef, useState } from 'react'
import { Bell, CheckCheck, Eye, FileText, Filter, Inbox, Pill, Plus, QrCode, Settings, X } from 'lucide-react'
import BHCFilterToolbar from '../../components/users/bhc/BHCFilterToolbar'
import StatusBadge from '../../components/users/shared/StatusBadge'
import PatientMedicineRequestComposer from '../../components/users/patients/PatientMedicineRequestComposer'
import { PrescriptionRequestSteps } from '../../components/users/shared/MedicineRequestProgress'
import { PatientMedicineRequestStub } from '../../components/users/bhc/BHCReferralStub'
import NotificationSettings from '../../components/users/shared/NotificationSettings'
import { fetchReferrals } from '../../services/referrals'
import { fetchPatientMedicineDistributions, fetchPatientMedicineRequests, groupPatientMedicineRequests } from '../../services/medicines'
import './PatientListPreviews.css'

const formatDate = value => value ? new Intl.DateTimeFormat('en-PH', { month: 'short', day: '2-digit', year: 'numeric', timeZone: 'Asia/Manila' }).format(new Date(value)) : '—'
const titleCase = value => String(value || '').replaceAll('_', ' ').replace(/^./, letter => letter.toUpperCase())
const defaultFilters = { search: '', date: '', status: '' }
const matches = (text, search) => text.toLowerCase().includes(search.trim().toLowerCase())

function PageHeading({ section, title, description, children }) {
  return <div className="patient-page-heading"><div><span>{section}</span><h1>{title}</h1><p>{description}</p></div>{children}</div>
}
function ListTabs({ label, tabs, value, onChange }) {
  return <nav className="patient-list-tabs" aria-label={label}>{tabs.map(([key, text, count]) => <button type="button" key={key} aria-pressed={value === key} onClick={() => onChange(key)}>{text}<span>{count}</span></button>)}</nav>
}
function ResultFooter({ count, noun }) {
  return <footer className="patient-list-results"><span>Showing {count} {noun}{count === 1 ? '' : 's'}</span><span>Sample records · Design preview</span></footer>
}
function EmptyRows({ columns, message = 'No records match your filters.' }) {
  return <tr><td colSpan={columns}><div className="patient-list-empty"><Inbox size={27} /><strong>{message}</strong><span>Try another search or clear your filters.</span></div></td></tr>
}
function Detail({ label, children }) {
  return <div><dt>{label}</dt><dd>{children || 'Not recorded'}</dd></div>
}
function PreviewDialog({ title, subtitle, children, onClose, wide = false, className = '' }) {
  const ref = useRef(null)
  const id = useId()
  useEffect(() => { const dialog = ref.current; dialog.showModal(); return () => dialog.close() }, [])
  return <dialog ref={ref} className={`patient-list-dialog ${wide ? 'patient-list-dialog--wide' : ''} ${className}`} aria-labelledby={id} onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <header><div><span>MEDICENA · PATIENT PORTAL</span><h2 id={id}>{title}</h2>{subtitle && <p>{subtitle}</p>}</div><button aria-label="Close dialog" type="button" onClick={onClose}><X size={21} /></button></header><div className="patient-list-dialog-body">{children}</div>
  </dialog>
}

export function PastReferralsPreview() {
  const [rows, setRows] = useState([])
  const [filters, setFilters] = useState(defaultFilters)
  const [tab, setTab] = useState('all')
  const [selected, setSelected] = useState(null)
  const [loading, setLoading] = useState(true)
  useEffect(() => { let active = true; fetchReferrals().then(records => { if (active) { setRows(records.filter(row => ['completed','cancelled','rejected'].includes(row.status))); setLoading(false) } }); return () => { active = false } }, [])
  const update = (key, value) => setFilters(current => ({ ...current, [key]: value }))
  const filtered = rows.filter(row => (tab === 'all' || row.status === tab) && (!filters.status || row.status === filters.status) && (!filters.date || row.date.slice(0,10) === filters.date) && matches(`${row.code} ${row.referredTo} ${row.chiefComplaint}`, filters.search))
  const reset = () => { setFilters(defaultFilters); setTab('all') }
  return <div className="patient-list-page">
    <PageHeading section="Referral" title="Past Referrals" description="Review your referral records and find the details you need." />
    <ListTabs label="Past referral status" value={tab} onChange={value => { setTab(value); update('status','') }} tabs={ [['all','All Records',rows.length],['completed','Completed',rows.filter(row => row.status === 'completed').length],['cancelled','Cancelled',rows.filter(row => row.status === 'cancelled').length]] } />
    <BHCFilterToolbar placeholder="Search referral code, facility, or reason..." searchLabel="Search past referrals" value={filters.search} onSearch={value => update('search',value)} active={Boolean(filters.date || filters.status)}>
      <label><span>Date submitted</span><input aria-label="Referral date" type="date" value={filters.date} onChange={event => update('date',event.target.value)} /></label>
      <label><span>Status</span><select aria-label="Referral status" value={filters.status} onChange={event => { update('status',event.target.value); setTab('all') }}><option value="">All Statuses</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option><option value="rejected">Rejected</option></select></label>
      <button type="button" onClick={reset}><Filter size={15} />Clear Filters</button>
    </BHCFilterToolbar>
    <section className="patient-list-card" aria-label="Referral records"><header><div><FileText size={18} /><h2>Referral Records</h2></div><span>{filtered.length} records</span></header><div className="patient-list-table-wrap"><table className="patient-list-table"><thead><tr><th>Referral / Facility</th><th>Reason</th><th>Date Submitted</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {loading ? <EmptyRows columns={5} message="Loading sample referral records..." /> : filtered.length ? filtered.map(row => <tr key={row.id}><td data-label="Referral / Facility"><strong>{row.code}</strong><small>{row.referredTo}</small></td><td data-label="Reason">{row.chiefComplaint}</td><td data-label="Date submitted" className="patient-list-date">{formatDate(row.date)}</td><td data-label="Status"><StatusBadge status={row.status} /></td><td data-label="Action"><button className="patient-list-action" type="button" onClick={() => setSelected(row)}><Eye size={15} />View Details</button></td></tr>) : <EmptyRows columns={5} />}
    </tbody></table></div><ResultFooter count={filtered.length} noun="referral" /></section>
    {selected && <PreviewDialog title="Referral Details" subtitle={selected.code} onClose={() => setSelected(null)}><dl className="patient-list-detail-grid"><Detail label="Patient">{selected.patient}</Detail><Detail label="Status"><StatusBadge status={selected.status} /></Detail><Detail label="Submitted from">{selected.referredFrom}</Detail><Detail label="Referred to">{selected.referredTo}</Detail><Detail label="Date submitted">{formatDate(selected.date)}</Detail><Detail label="Referred by">{selected.referredBy}</Detail><Detail label="Reason for referral">{selected.chiefComplaint}</Detail><Detail label="Clinical notes">{selected.otherDiagnosis || 'No additional notes recorded.'}</Detail></dl><footer className="patient-list-dialog-actions"><button className="patient-list-action" onClick={() => setSelected(null)}>Close</button></footer></PreviewDialog>}
  </div>
}

export function MedicineRequestsPreview() {
  const [requests, setRequests] = useState([])
  const [distributions, setDistributions] = useState([])
  const [filters, setFilters] = useState(defaultFilters)
  const [tab, setTab] = useState('active')
  const [modal, setModal] = useState(null)
  const [version, setVersion] = useState(0)
  const [loading, setLoading] = useState(true)
  useEffect(() => { let active = true; Promise.all([fetchPatientMedicineRequests(),fetchPatientMedicineDistributions()]).then(([records,received]) => { if (active) { setRequests(records); setDistributions(received); setLoading(false) } }); return () => { active = false } }, [version])
  const groups = groupPatientMedicineRequests(requests)
  const active = groups.filter(group => !group.finished)
  const past = groups.filter(group => group.finished)
  const update = (key,value) => setFilters(current => ({ ...current,[key]:value }))
  const source = tab === 'received' ? distributions : tab === 'active' ? active : past
  const filtered = source.filter(row => {
    const name = row.items ? row.items.map(item => `${item.medicineName} ${item.type} ${item.dosage}`).join(' ') : `${row.medicineName} ${row.type} ${row.dosage}`
    const status = row.items ? row.status : 'Received'
    const date = row.items ? row.createdAt : row.distributedAtTimestamp
    return (!filters.status || status === filters.status) && (!filters.date || date.slice(0,10) === filters.date) && matches(`${row.id} ${name}`,filters.search)
  })
  const statuses = [...new Set(source.map(row => row.items ? row.status : 'Received'))]
  const close = () => { setModal(null); setVersion(value => value + 1) }
  return <div className="patient-list-page">
    <PageHeading section="Medicine" title="Medicine Requests" description="Submit a prescription, follow your requests, and review medicines received."><button className="patient-list-primary" type="button" onClick={() => setModal({type:'new'})}><Plus size={17} />New Request</button></PageHeading>
    <ListTabs label="Medicine request navigation" value={tab} onChange={value => { setTab(value); setFilters(defaultFilters) }} tabs={ [['active','Current Requests',active.length],['past','Past Requests',past.length],['received','Medicines Received',distributions.length]] } />
    <BHCFilterToolbar placeholder="Search request code, medicine, or dosage..." searchLabel="Search medicine requests" value={filters.search} onSearch={value => update('search',value)} active={Boolean(filters.date || filters.status)}>
      <label><span>{tab === 'received' ? 'Date received' : 'Date requested'}</span><input aria-label="Medicine request date" type="date" value={filters.date} onChange={event => update('date',event.target.value)} /></label>
      <label><span>Status</span><select aria-label="Medicine request status" value={filters.status} onChange={event => update('status',event.target.value)}><option value="">All Statuses</option>{statuses.map(status => <option key={status}>{status}</option>)}</select></label>
      <button type="button" onClick={() => setFilters(defaultFilters)}><Filter size={15} />Clear Filters</button>
    </BHCFilterToolbar>
    <section className="patient-list-card" aria-label={tab === 'received' ? 'Medicines received' : 'Medicine requests'}><header><div><Pill size={18} /><h2>{tab === 'received' ? 'Medicines Received' : tab === 'past' ? 'Past Medicine Requests' : 'Current Medicine Requests'}</h2></div><span>{filtered.length} records</span></header><div className="patient-list-table-wrap"><table className="patient-list-table patient-list-table--medicine"><thead><tr><th>Reference</th><th>Medicine / Quantity</th><th>{tab === 'received' ? 'Date Received' : 'Date Requested'}</th><th>Status</th><th>Action</th></tr></thead><tbody>
      {loading ? <EmptyRows columns={5} message="Loading sample medicine requests..." /> : filtered.length ? filtered.map(row => {
        const item = row.items?.[0] || row
        return <tr key={row.id}><td data-label="Reference"><strong>{row.id}</strong><small>Ibabang Iyam BHC</small></td><td data-label="Medicine / Quantity"><strong>{item.medicineName}{row.items?.length > 1 && ` + ${row.items.length - 1} more`}</strong><small>{item.type} · {item.dosage}</small><small>{row.items ? row.items.reduce((sum,item) => sum + item.quantity,0) : row.quantity} units</small></td><td data-label={tab === 'received' ? 'Date received' : 'Date requested'} className="patient-list-date">{formatDate(row.createdAt || row.distributedAtTimestamp)}</td><td data-label="Status"><StatusBadge status={row.status || 'Received'} /></td><td data-label="Action"><button className="patient-list-action" type="button" onClick={() => setModal({type:row.items ? 'request':'distribution',row})}><Eye size={15} />View Details</button></td></tr>
      }) : <EmptyRows columns={5} />}
    </tbody></table></div><ResultFooter count={filtered.length} noun={tab === 'received' ? 'distribution' : 'request'} /></section>
    <p className="patient-list-footnote"><FileText size={15} />A doctor’s prescription is required for a new patient medicine request.</p>
    {modal?.type === 'new' && <PatientMedicineRequestComposer subtitle="Add the medicines on your prescription." onClose={close} onSubmitted={close} />}
    {modal?.type === 'request' && <PreviewDialog title="Medicine Request Details" subtitle={modal.row.id} onClose={close}><div className="patient-list-detail-status"><strong>{modal.row.title}</strong><StatusBadge status={modal.row.status} /></div><dl className="patient-list-detail-grid"><Detail label="Patient">{modal.row.items[0].patientName}</Detail><Detail label="Date requested">{formatDate(modal.row.createdAt)}</Detail><Detail label="Health center">{modal.row.items[0].facility}</Detail><Detail label="Barangay">{modal.row.items[0].barangay}</Detail></dl>{modal.row.items.map(item => <section className="patient-list-request-line" key={item.backendId}><h3>{item.medicineName}</h3><p>{item.type} · {item.dosage} · {item.quantity} units</p><PrescriptionRequestSteps request={item} /></section>)}<footer className="patient-list-dialog-actions"><button className="patient-list-action" onClick={close}>Close</button><button className="patient-list-primary" onClick={() => setModal({type:'stub',row:modal.row})}><QrCode size={17} />View Request Stub</button></footer></PreviewDialog>}
    {modal?.type === 'distribution' && <PreviewDialog title="Medicine Received" subtitle={modal.row.id} onClose={close}><dl className="patient-list-detail-grid"><Detail label="Medicine">{modal.row.medicineName}</Detail><Detail label="Form / Dosage">{modal.row.type} · {modal.row.dosage}</Detail><Detail label="Quantity received">{modal.row.quantity} units</Detail><Detail label="Date received">{formatDate(modal.row.distributedAtTimestamp)}</Detail><Detail label="Health center">{modal.row.facility}</Detail><Detail label="Instructions">{modal.row.instructions}</Detail></dl><footer className="patient-list-dialog-actions"><button className="patient-list-action" onClick={close}>Close</button></footer></PreviewDialog>}
    {modal?.type === 'stub' && <PatientMedicineRequestStub group={modal.row} onClose={close} />}
  </div>
}

export function NotificationsPreview({ notifications, onOpen, onMarkAllRead }) {
  const [filters,setFilters] = useState({search:'',date:'',status:''})
  const [tab,setTab] = useState('all')
  const [settings,setSettings] = useState(false)
  const update = (key,value) => setFilters(current => ({...current,[key]:value}))
  const unread = notifications.filter(notice => !notice.read).length
  const filtered = notifications.filter(notice => (tab === 'all' || (tab === 'unread' ? !notice.read : notice.type === tab)) && (!filters.status || (filters.status === 'read' ? notice.read : !notice.read)) && (!filters.date || notice.createdAt.slice(0,10) === filters.date) && matches(`${notice.title} ${notice.message}`,filters.search))
  return <div className="patient-list-page">
    <PageHeading section="Account" title="Notifications" description="View referral updates, medicine requests, and account notices."><button className="patient-list-action" onClick={() => setSettings(true)}><Settings size={16} />Notification Settings</button></PageHeading>
    <ListTabs label="Notification categories" value={tab} onChange={setTab} tabs={ [['all','All Notifications',notifications.length],['unread','Unread',unread],...['referral','medicine','system'].map(type => [type,titleCase(type),notifications.filter(n => n.type === type).length])] } />
    <BHCFilterToolbar placeholder="Search notifications..." searchLabel="Search patient notifications" value={filters.search} onSearch={value => update('search',value)} active={Boolean(filters.date || filters.status)} actions={<button className="patient-list-action patient-list-mark-read" disabled={!unread} onClick={onMarkAllRead}><CheckCheck size={16} />Mark all read</button>}>
      <label><span>Date</span><input aria-label="Notification date" type="date" value={filters.date} onChange={event => update('date',event.target.value)} /></label>
      <label><span>Read status</span><select aria-label="Notification read status" value={filters.status} onChange={event => update('status',event.target.value)}><option value="">All Statuses</option><option value="unread">Unread</option><option value="read">Read</option></select></label>
      <button type="button" onClick={() => {setFilters(defaultFilters);setTab('all')}}><Filter size={15} />Clear Filters</button>
    </BHCFilterToolbar>
    <section className="patient-list-card" aria-label="Patient notifications"><header><div><Bell size={18} /><h2>Latest Updates</h2></div><span>{unread} unread</span></header><ul className="patient-preview-notices">{filtered.length ? filtered.map(notice => <li key={notice.id} data-unread={!notice.read}><span className="patient-preview-notice-symbol">{notice.type === 'medicine' ? <Pill size={21} /> : notice.type === 'referral' ? <FileText size={21} /> : <Bell size={21} />}</span><div><div className="patient-preview-notice-meta"><span>{titleCase(notice.type)}</span><time>{formatDate(notice.createdAt)}</time>{!notice.read && <i aria-label="Unread" />}</div><h2>{notice.title}</h2><p>{notice.message}</p></div><button className="patient-list-action" onClick={() => onOpen(notice)}><Eye size={15} />{notice.type === 'referral' ? 'View Referral' : notice.type === 'medicine' ? 'View Request' : 'View Details'}</button></li>) : <li className="patient-list-empty"><Inbox size={27} /><strong>No matching notifications.</strong><span>Try another search or clear your filters.</span></li>}</ul><ResultFooter count={filtered.length} noun="notification" /></section>
    {settings && <PreviewDialog title="Notification Settings" wide onClose={() => setSettings(false)}><NotificationSettings /></PreviewDialog>}
  </div>
}
