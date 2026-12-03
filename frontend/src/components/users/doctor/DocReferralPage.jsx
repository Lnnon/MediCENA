import StatusBadge from '../shared/StatusBadge'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Eye, FileText, Loader2, RotateCcw, Stethoscope, UserRound, X } from 'lucide-react'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'
import ClinicalDocumentDialog from '../shared/ClinicalDocumentDialog'
import DocClinicalRecordDialog from './DocClinicalRecordDialog'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import { reportDate } from '../../../services/csvExport'
import './DocConsultationLayout.css'
import './DocRecordLists.css'

const formatStatus = (status) =>
  status ? status.charAt(0).toUpperCase() + status.slice(1).replace('-', ' ') : 'Pending'

const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-PH', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
}) : 'Not recorded'
const referralTabs = [
  { key: 'new', label: 'New', statuses: ['pending', 'seen'], empty: 'New referrals assigned to you will appear here.' },
  { key: 'accepted', label: 'Accepted', statuses: ['accepted'], empty: 'Referrals you accept will appear here for consultation.' },
  { key: 'past', label: 'Past', statuses: ['completed', 'cancelled', 'rejected'], empty: 'Completed, cancelled, and rejected referrals will appear here.' },
]

function DocReferralPage({ referrals = [], isLoading = false, errorMessage = '', onAcceptReferral, onGoToConsultation }) {
  const [tab, setTab] = useState('new')
  const tabsId = useId()
  const tabs = useRef(null)
  const category = referralTabs.find((item) => item.key === tab)
  const [viewedReferral, setViewedReferral] = useState(null)
  const [documentData, setDocumentData] = useState(null)
  const [accepted, setAccepted] = useState(null)
  const [accepting, setAccepting] = useState(false)
  const confirmation = useRef(null)
  const results = useRef(null)
  useEffect(() => {
    if (accepted) confirmation.current?.showModal()
  }, [accepted])

  const accept = async (referral) => {
    if (accepting) return
    setAccepting(true)
    try {
      const saved = await onAcceptReferral(referral)
      if (saved) {
        setViewedReferral(null)
        setTab('accepted')
        if (results.current) results.current.scrollTop = 0
        setAccepted(saved)
      }
    } finally {
      setAccepting(false)
    }
  }
  const [filters, setFilters] = useState({
    search: '',
    barangay: '',
    date: '',
  })

  const barangays = useMemo(
    () => [...new Set(referrals.map((referral) => referral.barangay).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
    [referrals],
  )

  const filteredReferrals = useMemo(() => {
    return referrals.filter((referral) => {
      const searchText = filters.search.trim().toLowerCase()
      const matchesSearch = [referral.patient, referral.code, referral.referredFrom, referral.barangay, referral.specialty, referral.chiefComplaint]
        .some((value) => String(value || '').toLowerCase().includes(searchText))

      return (
        category.statuses.includes(referral.status) && matchesSearch &&
        (!filters.barangay || referral.barangay === filters.barangay) &&
        (!filters.date || reportDate(referral.date).slice(0, 10) === filters.date)
      )
    })
  }, [filters, referrals, category])

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
    if (results.current) results.current.scrollTop = 0
  }

  const clearFilters = () => {
    setFilters({ search: '', barangay: '', date: '' })
    if (results.current) results.current.scrollTop = 0
  }

  const changeTab = (key) => {
    setTab(key)
    if (results.current) results.current.scrollTop = 0
  }

  const navigateTabs = (event) => {
    const index = referralTabs.findIndex((item) => item.key === tab)
    const nextIndex = event.key === 'Home' ? 0 : event.key === 'End' ? referralTabs.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % referralTabs.length
        : event.key === 'ArrowLeft' ? (index + referralTabs.length - 1) % referralTabs.length : null
    if (nextIndex === null) return
    event.preventDefault()
    changeTab(referralTabs[nextIndex].key)
    tabs.current?.querySelectorAll('[role="tab"]')[nextIndex]?.focus()
  }

  return (
    <>
      <section className="doc-record-list-page" aria-label="Assigned referrals">
        <div className="doc-page-heading">
          <div><span>Referral</span><h1>Referral Page</h1><p>Review new referrals, open accepted cases, and view past records.</p></div>
        </div>

        <div ref={tabs} className="doc-referral-tabs" role="tablist" aria-label="Referral categories" onKeyDown={navigateTabs}>
          {referralTabs.map((item) => (
            <button key={item.key} id={tabsId + '-' + item.key} role="tab" type="button"
              aria-selected={tab === item.key} aria-controls={tabsId + '-panel'} tabIndex={tab === item.key ? 0 : -1}
              onClick={() => changeTab(item.key)}>
              {item.label}<span>{referrals.filter((referral) => item.statuses.includes(referral.status)).length}</span>
            </button>
          ))}
        </div>

        <BHCFilterToolbar placeholder="Search patient, complaint, or referral…" searchLabel="Search assigned referrals"
          value={filters.search} onSearch={(value) => updateFilter('search', value)} active={Boolean(filters.barangay || filters.date)}>
          <label>Barangay
            <SearchableReferralSelect name="referralBarangayFilter" label="Barangay" placeholder="Search barangays…"
              value={filters.barangay} items={[{ value: '', label: 'All Barangays' }, ...barangays.map((barangay) => ({ value: barangay, label: barangay }))]}
              onValueChange={(value) => updateFilter('barangay', value)} />
          </label>
          <label>Referral Date
            <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
          </label>
          <button type="button" onClick={clearFilters}><RotateCcw size={15} aria-hidden="true" />Reset Filters</button>
        </BHCFilterToolbar>

        <div ref={results} id={tabsId + '-panel'} className="doc-record-list-scroll" role="tabpanel" aria-labelledby={tabsId + '-' + tab} tabIndex={0} aria-busy={isLoading}>
          {isLoading ? (
            <div className="doc-record-empty" role="status"><Loader2 className="cho-map-spin" size={24} aria-hidden="true" /><p>Loading assigned referrals…</p></div>
          ) : errorMessage ? (
            <div className="patient-alert" role="alert"><AlertTriangle size={18} aria-hidden="true" />{errorMessage}</div>
          ) : filteredReferrals.length > 0 ? (
            <div className="doc-record-table doc-referral-record-table" role="table" aria-label="Assigned referrals">
              <BHCListHeader columns={['Patient', 'Referral Details', 'Date & Time', 'Status', 'Actions']} />
              {filteredReferrals.map((referral) => (
                <article key={referral.id} className="doc-record-row doc-referral-record-row" role="row">
                  <div className="doc-record-identity" role="cell">
                    <span className="doc-record-avatar" aria-hidden="true"><UserRound size={20} /></span>
                    <div>
                      <button type="button" className="doc-record-name" aria-haspopup="dialog" onClick={() => setViewedReferral(referral)}>{referral.patient}</button>
                      <p>{typeof referral.age === 'number' ? referral.age + ' years old' : referral.age || 'Age not set'} · {referral.sex || 'Sex not recorded'}</p>
                    </div>
                  </div>
                  <div className="doc-record-cell doc-record-details" role="cell">
                    <span className="doc-record-mobile-label">Referral Details</span>
                    <strong title={referral.chiefComplaint}>{referral.chiefComplaint || 'Complaint not recorded'}</strong>
                    <small>{referral.code} · {referral.specialty}</small>
                    <small title={referral.referredFrom}>{referral.referredFrom || referral.barangay || 'BHC not recorded'}</small>
                  </div>
                  <div className="doc-record-cell doc-record-date" role="cell">
                    <span className="doc-record-mobile-label">Date &amp; Time</span>
                    <time dateTime={referral.date || undefined}>{formatDate(referral.date)}</time>
                    {referral.date && <small>{new Date(referral.date).toLocaleTimeString('en-PH', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' })}</small>}
                  </div>
                  <div className="doc-record-cell doc-record-status" role="cell">
                    <span className="doc-record-mobile-label">Status</span><StatusBadge status={referral.status}>{formatStatus(referral.status)}</StatusBadge>
                  </div>
                  <div className="doc-record-actions" role="cell">
                    <button className="doc-record-button" type="button" aria-haspopup="dialog"
                      aria-label={'View form for ' + referral.patient} onClick={() => setViewedReferral(referral)}><Eye size={14} aria-hidden="true" />View Form</button>
                    {['pending', 'seen'].includes(referral.status) && <button className="doc-record-button doc-record-button-accept" type="button"
                      aria-label={'Accept referral for ' + referral.patient} disabled={accepting}
                      onClick={() => accept(referral)}><Check size={14} aria-hidden="true" />Accept</button>}
                    {referral.status === 'accepted' && <button className="doc-record-button doc-record-button-accept" type="button"
                      aria-label={'Open consultation for ' + referral.patient} onClick={() => onGoToConsultation(referral)}><Stethoscope size={14} aria-hidden="true" />Consult</button>}
                  </div>
                </article>
              ))}
            </div>
          ) : (
            <div className="doc-record-empty" role="status">
              <FileText size={25} aria-hidden="true" /><h2>No {category.label.toLowerCase()} referrals found</h2>
              <p>{filters.search || filters.barangay || filters.date ? 'Try another search or reset your filters.' : category.empty}</p>
              {(filters.search || filters.barangay || filters.date) && <button className="doc-record-button" type="button" onClick={clearFilters}>Clear Filters</button>}
            </div>
          )}
        </div>
      </section>

      {accepted && <dialog ref={confirmation} className="mc-modal doc-accept-confirmation" aria-labelledby="accepted-title" onClose={() => {
        setAccepted(null)
        tabs.current?.querySelector('[aria-selected="true"]')?.focus()
      }}>
        <header className="mc-modal-header"><h2 id="accepted-title">Referral accepted</h2><button className="mc-modal-close" type="button" aria-label="Close acceptance confirmation" onClick={() => confirmation.current.close()}><X size={18} /></button></header>
        <p>Open the consultation form for <strong>{accepted.patient}</strong> ({accepted.code})?</p>
        <footer className="mc-modal-actions"><button type="button" className="mc-modal-button mc-modal-secondary secondary-action-button" onClick={() => confirmation.current.close()}>View Accepted List</button>
          <button type="button" className="mc-modal-button mc-modal-primary primary-action-button" autoFocus onClick={() => onGoToConsultation(accepted)}>Go to Consultation</button></footer>
      </dialog>}

      {viewedReferral && <DocClinicalRecordDialog
        referral={referrals.find((item) => item.id === viewedReferral.id) || viewedReferral}
        onClose={() => setViewedReferral(null)}
        onPrescription={(referral) => setDocumentData({ referral, consultation: referral.consultationRecord, prescriptionSheet: true })}
        onCertificate={(referral) => setDocumentData({ referral, consultation: referral.consultationRecord })}
        actions={<>
          {['pending', 'seen'].includes(viewedReferral.status) && <button type="button" className="mc-modal-button mc-modal-primary"
            disabled={accepting} onClick={() => accept(viewedReferral)}><Check size={15} aria-hidden="true" />Accept Referral</button>}
          {viewedReferral.status === 'accepted' && <button type="button" className="mc-modal-button mc-modal-primary"
            onClick={() => onGoToConsultation(viewedReferral)}><Stethoscope size={15} aria-hidden="true" />Open Consultation</button>}
        </>} />}
      {documentData && <ClinicalDocumentDialog {...documentData} onClose={() => setDocumentData(null)} />}

    </>
  )
}

export default DocReferralPage
