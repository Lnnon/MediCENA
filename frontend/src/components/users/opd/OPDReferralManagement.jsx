import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, Edit, Eye, RotateCcw, Save, X, Stethoscope, UserRound } from 'lucide-react'
import { fetchDoctors } from '../../../services/users'
import { addReferralVitalSign, hasCompleteOpdVitals, recordReferralVitals, updateReferral } from '../../../services/referrals'
import { getApiErrorMessage } from '../../../services/apiErrors'
import VitalSignHistory from '../shared/VitalSignHistory'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import OPDVitalSignForm from './OPDVitalSignForm'
import BHCListHeader from '../bhc/BHCListHeader'
import './OPDReferralListLayout.css'

const emptyFilters = { search: '', barangay: '', doctor: '', status: '', date: '' }

function ReferralFields({ fields }) {
  return <dl className="opd-detail-grid">{fields.map(([label, value, Icon]) => (
    <div key={label}>
      <dt>{Icon && <Icon size={14} aria-hidden="true" />}{label}</dt>
      <dd>{value || 'Not recorded'}</dd>
    </div>
  ))}</dl>
}

function OPDReferralManagement({ referrals, onSaved }) {
  const showSuccessToast = useSuccessToast()
  const [tab, setTab] = useState('all')
  const [filters, setFilters] = useState(emptyFilters)
  const [editing, setEditing] = useState(null)
  const [viewing, setViewing] = useState(null)
  const [detailTab, setDetailTab] = useState('vitals')
  const [doctors, setDoctors] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const results = useRef(null)
  const dialog = useRef(null)
  const activeDialog = editing ? 'edit' : viewing ? 'details' : null
  const canRecordVitals = viewing && !['completed', 'cancelled', 'rejected'].includes(viewing.status)
  const needsOpdVitals = editing && !editing.assignedDoctorId && !hasCompleteOpdVitals(editing)

  useEffect(() => {
    if (!activeDialog) return
    const element = dialog.current
    const opener = document.activeElement
    element.showModal()
    return () => {
      element.close()
      opener?.focus()
    }
  }, [activeDialog])

  useEffect(() => {
    let active = true
    fetchDoctors().then((items) => { if (active) setDoctors(items) }).catch(() => { if (active) setError('Unable to load doctors.') })
    return () => { active = false }
  }, [])
  const openDetails = (referral) => {
    setError('')
    setViewing(referral)
  }
  const closeDialog = () => {
    if (saving) return
    setEditing(null)
    setViewing(null)
    setError('')
  }
  const cancelDialog = (event) => {
    event.preventDefault()
    closeDialog()
  }
  const save = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setSaving(true)
    try {
      await updateReferral(editing.id, { status: form.get('status'), specialty: form.get('specialty'), reason: form.get('reason'), call_taken_by: form.get('callTakenBy'), assigned_doctor: form.get('doctor') ? Number(form.get('doctor')) : null })
      setEditing(null); setError(''); await onSaved()
      showSuccessToast('Referral details updated.')
    } catch (requestError) { setError(getApiErrorMessage(requestError, 'Unable to save referral. Check the selected doctor and referral information.')) }
    finally { setSaving(false) }
  }
  const barangays = [...new Set(referrals.map((item) => item.barangay))].sort()
  const saveVitals = async (event) => {
    event.preventDefault()
    const form = event.currentTarget
    const values = Object.fromEntries(new FormData(form))
    setSaving(true)
    try {
      const recorded = await recordReferralVitals(viewing.id, values)
      setViewing((current) => addReferralVitalSign(current, recorded))
      setError('')
      form.reset()
      await onSaved()
      showSuccessToast('OPD vital signs recorded.')
    } catch (requestError) { setError(getApiErrorMessage(requestError, 'Unable to save OPD vital signs.')) }
    finally { setSaving(false) }
  }
  const assignedDoctors = [...new Set(referrals.map((item) => item.assignedDoctor))].sort()
  const scrollToStart = () => {
    if (results.current) results.current.scrollTop = 0
  }
  const updateFilter = (field, value) => { scrollToStart(); setFilters((current) => ({ ...current, [field]: value })) }
  const matchesTab = (item, selected) => selected === 'all' || (selected === 'current' ? !['completed', 'rejected', 'cancelled'].includes(item.status) : selected === 'new' ? ['pending', 'seen'].includes(item.status) && !item.assignedDoctorId : ['completed', 'rejected', 'cancelled'].includes(item.status))
  const items = referrals.filter((item) => matchesTab(item, tab) &&
    [item.patient, item.code, item.barangay, item.status, item.assignedDoctor, item.specialty, item.referredFrom].some((value) => String(value || '').toLowerCase().includes(filters.search.trim().toLowerCase())) &&
    (!filters.barangay || item.barangay === filters.barangay) &&
    (!filters.doctor || item.assignedDoctor === filters.doctor) &&
    (!filters.status || item.status === filters.status) &&
    (!filters.date || item.date?.slice(0, 10) === filters.date),
  )
  return <div className="opd-referral-workspace opd-manage-referrals">
    <div className="cho-page-heading"><div><span>Referral</span><h1>Manage Referrals</h1><p>Review patient referrals, assign doctors, and coordinate referral progress.</p></div></div>
    {error && !activeDialog && <p className="patient-alert" role="alert">{error}</p>}
    <div className="opd-list-tabs" role="group" aria-label="Referral categories">{[['all', 'All Referrals'], ['current', 'Current Referrals'], ['new', 'New Referrals'], ['past', 'Past Referrals']].map(([key, label]) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); scrollToStart() }}>{label}<span>{referrals.filter((item) => matchesTab(item, key)).length}</span></button>)}</div>
    <BHCFilterToolbar
      placeholder="Search patient or referral..."
      searchLabel="Search referrals"
      value={filters.search}
      onSearch={(value) => updateFilter('search', value)}
      active={Boolean(filters.barangay || filters.doctor || filters.status || filters.date)}
    >
        <label><span>Barangay</span><select value={filters.barangay} onChange={(event) => updateFilter('barangay', event.target.value)}><option value="">All Barangays</option>{barangays.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>Assigned Doctor</span><select value={filters.doctor} onChange={(event) => updateFilter('doctor', event.target.value)}><option value="">All Doctors</option>{assignedDoctors.map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>Status</span><select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}><option value="">All Statuses</option>{['pending', 'seen', 'accepted', 'completed', 'rejected', 'cancelled'].map((item) => <option key={item}>{item}</option>)}</select></label>
        <label><span>Referral Date</span><input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} /></label>
        <button type="button" onClick={() => { setFilters(emptyFilters); scrollToStart() }}><RotateCcw size={15} />Reset Filters</button>
    </BHCFilterToolbar>
    <section className="opd-referral-body">
      <article className="opd-referral-content">
        <div ref={results} className="bhc-scroll-cards" role="region" aria-label="Manage referral cards" tabIndex={0}>
          {items.length ? <div className="opd-referral-table opd-manage-referral-table" role="table" aria-label="Manage referrals">
            <BHCListHeader columns={['Patient', 'Source / Barangay', 'Assigned Doctor', 'Date', 'Status', 'Actions']} />
            {items.map((item) => (
            <article key={item.id} role="row" className={`opd-referral-card opd-referral-card-selectable${viewing?.id === item.id ? ' is-selected' : ''}`} onClick={() => openDetails(item)}>
              <div className="opd-referral-card-identity" role="cell">
                <span className="opd-list-avatar" aria-hidden="true"><UserRound size={20} strokeWidth={1.8} /></span>
                <div>
                  <h3><button type="button" className="opd-list-patient-name" aria-haspopup="dialog" onClick={(event) => { event.stopPropagation(); openDetails(item) }}>{item.patient}</button></h3>
                  <p>{item.code}</p>
                </div>
              </div>
              <div className="opd-referral-cell" role="cell">
                <span className="opd-referral-cell-label">Source / Barangay</span>
                <span>{String(item.referredFrom || 'Not recorded').replace(/\s+barangay health center$/i, ' BHC')}</span>
                {item.barangay && <small>{item.barangay}</small>}
              </div>
              <div className="opd-referral-cell" role="cell">
                <span className="opd-referral-cell-label">Assigned Doctor</span>
                <span>{item.assignedDoctor || 'Unassigned'}</span>
              </div>
              <div className="opd-referral-cell" role="cell">
                <span className="opd-referral-cell-label">Date</span>
                {item.date ? <time dateTime={item.date}>{new Date(item.date).toLocaleDateString('en-PH', { timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric' })}</time> : 'Not recorded'}
              </div>
              <div className="opd-referral-cell" role="cell">
                <span className="opd-referral-cell-label">Status</span>
                <StatusBadge status={item.status} />
              </div>
              <div className="opd-referral-card-actions" role="cell" onClick={(event) => event.stopPropagation()}>
                <button className="request-view-button" type="button" aria-haspopup="dialog" onClick={() => openDetails(item)}><Eye size={13} aria-hidden="true" />View</button>
                <button className="request-view-button department-edit-button" type="button" aria-haspopup="dialog" onClick={() => { setEditing(item); setError('') }}><Edit size={13} aria-hidden="true" />Edit</button>
              </div>
            </article>
          ))}
          </div> : <div className="patient-alert" role="status"><AlertTriangle size={16} />No referrals match your filters.</div>}
        </div>
      </article>
    </section>

    {activeDialog === 'details' && (
      <dialog ref={dialog} className="mc-modal mc-modal-workflow opd-referral-details-dialog" aria-labelledby="opd-view-title" onCancel={cancelDialog}>
        <header className="mc-modal-header">
          <h2 id="opd-view-title">{viewing.isWalkIn ? 'Walk-in Visit' : 'Referral Details'}</h2>
          <button className="mc-modal-close" type="button" autoFocus disabled={saving} aria-label="Close referral details" onClick={closeDialog}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="mc-modal-scroll mc-modal-workflow-grid">
          <div className="mc-modal-workflow-column">
            <div className="opd-detail-identity">
              <span className="opd-list-avatar" aria-hidden="true">{String(viewing.patient || '').split(' ').map((part) => part[0]).slice(0, 2).join('')}</span>
              <div>
                <h3>{viewing.patient}</h3>
                <p>{viewing.code || 'Reference not recorded'}</p>
              </div>
              <StatusBadge status={viewing.status || 'Not recorded'} />
            </div>

            <section className="mc-modal-panel mc-modal-workflow-column">
              <h3 className="mc-modal-panel-heading">Visit Info</h3>
              <ReferralFields fields={[
                ['Recorded Time & Date', viewing.date ? new Date(viewing.date).toLocaleString('en-PH') : null, CalendarDays],
                ['Assigned Doctor', viewing.assignedDoctor, Stethoscope],
                ['Specialty', viewing.specialty],
                [viewing.isWalkIn ? 'Reason for Visit' : 'Referral Reason', viewing.chiefComplaint],
              ]} />
            </section>
          </div>

          <div className="mc-modal-workflow-column">
            <div className="opd-detail-tabs" role="group" aria-label="Referral detail sections">
              {[['vitals', 'Vitals'], ['records', 'Medical Records'], ['referral', 'Referral Information']].map(([key, label]) => (
                <button className="mc-modal-choice" key={key} type="button" disabled={saving} aria-pressed={detailTab === key} onClick={() => setDetailTab(key)}>{label}</button>
              ))}
            </div>

            {detailTab === 'vitals' && (
              <>
                <VitalSignHistory referral={viewing} />
                {canRecordVitals && (
                  <OPDVitalSignForm id="opd-referral-vitals-form" onSubmit={saveVitals} key={viewing.id} />
                )}
              </>
            )}

            {detailTab === 'records' && (
              <>
                <section className="mc-modal-panel mc-modal-workflow-column">
                  <h3 className="mc-modal-panel-heading">Medical History (BHC)</h3>
                  <p className="opd-detail-note">{viewing.medicalHistory || 'Not recorded'}</p>
                </section>
                {viewing.consultationDetails?.length ? viewing.consultationDetails.map((record) => (
                  <article className="mc-modal-panel mc-modal-workflow-column" key={record.id}>
                    <h3 className="mc-modal-panel-heading">Consultation</h3>
                    <ReferralFields fields={[
                      ['Subjective', record.subjective],
                      ['Objective', record.objective],
                      ['Assessment: signs & symptoms', record.assessment],
                      ['Doctor diagnosis', record.diagnosis],
                      ['Treatment Plan', record.treatment_plan],
                    ]} />
                  </article>
                )) : <p className="opd-detail-note">No consultation recorded for this referral.</p>}
              </>
            )}

            {detailTab === 'referral' && (
              <section className="mc-modal-panel">
                <ReferralFields fields={[
                  ['Barangay', viewing.barangay],
                  [viewing.isWalkIn ? 'Visit Source' : 'Originating BHC', viewing.referredFrom],
                  ['Destination', viewing.referredTo],
                  ['Referred By', viewing.referredBy],
                  ['Call Taken By', viewing.callTakenBy],
                ]} />
              </section>
            )}
          </div>
        </div>

        <footer className="mc-modal-actions">
          {error && <p role="alert">{error}</p>}
          <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={closeDialog}>Close</button>
          {detailTab === 'vitals' && canRecordVitals && (
            <button className="mc-modal-button mc-modal-primary" type="submit" form="opd-referral-vitals-form" disabled={saving}>
              <Save size={15} aria-hidden="true" />{saving ? 'Saving…' : 'Save OPD vital signs'}
            </button>
          )}
        </footer>
      </dialog>
    )}

    {activeDialog === 'edit' && (
      <dialog ref={dialog} className="mc-modal mc-modal-workflow opd-edit-referral-dialog" aria-labelledby="opd-referral-title" onCancel={cancelDialog}>
        <header className="mc-modal-header">
          <div>
            <h2 id="opd-referral-title">{editing.isWalkIn ? 'Edit Walk-in Visit' : 'Edit Referral'}</h2>
            <p>{editing.code} · {editing.patient}</p>
          </div>
          <button className="mc-modal-close" type="button" autoFocus disabled={saving} aria-label="Close referral form" onClick={closeDialog}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <form id="opd-edit-referral-form" className="mc-modal-form mc-modal-scroll mc-modal-workflow-grid" onSubmit={save} key={editing.id}>
          <section className="mc-modal-panel mc-modal-workflow-column">
            <h3 className="mc-modal-panel-heading">Patient &amp; Referring Facility</h3>
            <label><span>Patient</span><input value={editing.patient} readOnly /></label>
            <label><span>{editing.isWalkIn ? 'Visit Source' : 'Originating BHC'}</span><input value={editing.referredFrom} readOnly /></label>
          </section>

          <section className="mc-modal-panel mc-modal-workflow-column">
            <h3 className="mc-modal-panel-heading">Clinical Referral &amp; Doctor Assignment</h3>
            <div className="mc-modal-fields">
              <label><span>Specialty</span><input name="specialty" defaultValue={editing.specialty} required /></label>
              <label>
                <span>Assigned Doctor</span>
                <select name="doctor" defaultValue={editing.assignedDoctorId || ''} disabled={needsOpdVitals}>
                  <option value="">Unassigned</option>
                  {editing.assignedDoctorId && !doctors.some((doctor) => doctor.userId === editing.assignedDoctorId) && (
                    <option value={editing.assignedDoctorId}>{editing.assignedDoctor} (current assignment)</option>
                  )}
                  {doctors.map((doctor) => <option key={doctor.userId} value={doctor.userId}>{doctor.name} — {doctor.specialty || 'General'}</option>)}
                </select>
                {needsOpdVitals && <small>Record all OPD vital signs in View before continuing.</small>}
              </label>
              <label>
                <span>Status</span>
                <select name="status" defaultValue={editing.status}>
                  {['pending', 'seen', 'accepted', 'completed', 'rejected', 'cancelled'].map((status) => (
                    <option key={status} disabled={needsOpdVitals && status !== editing.status && ['accepted', 'completed'].includes(status)}>{status}</option>
                  ))}
                </select>
              </label>
              <label><span>Call Taken By</span><input name="callTakenBy" defaultValue={editing.callTakenBy} /></label>
              <label><span>Referral Reason</span><textarea name="reason" defaultValue={editing.chiefComplaint} required rows="3" /></label>
            </div>
          </section>
        </form>

        <footer className="mc-modal-actions">
          {error && <p role="alert">{error}</p>}
          <button className="mc-modal-button mc-modal-secondary" disabled={saving} type="button" onClick={closeDialog}>Cancel</button>
          <button className="mc-modal-button mc-modal-primary" disabled={saving} type="submit" form="opd-edit-referral-form">
            <Save size={15} aria-hidden="true" />{saving ? 'Saving…' : 'Save Referral'}
          </button>
        </footer>
      </dialog>
    )}
  </div>
}
export default OPDReferralManagement
