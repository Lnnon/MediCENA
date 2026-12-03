import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, CalendarDays, Check, Clock, Eye, Filter, UserCheck, UserRound, X } from 'lucide-react'
import { addReferralVitalSign, fetchOpdReferrals, hasCompleteOpdVitals, recordReferralVitals, updateReferral } from '../../../services/referrals'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { fetchDoctors, fetchOnlineUsers } from '../../../services/users'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import ReferralQrScanner from '../shared/ReferralQrScanner'
import VitalSignHistory from '../shared/VitalSignHistory'
import OPDVitalSignForm from '../opd/OPDVitalSignForm'
import BHCListHeader from '../bhc/BHCListHeader'
import '../opd/OPDReferralSheet.css'

const specialtyAliases = {
  GP: 'GP (General Practitioner)',
  Pedia: 'Pediatrician',
  Psych: 'Psychiatrist',
  Gastro: 'Gastroenterologist',
  'OB/Gyne': 'OB-Gyne',
}

function formatRecordedDateTime(value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return {
    date: new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', month: 'short', day: '2-digit', year: 'numeric' }).format(date),
    time: new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Manila', hour: 'numeric', minute: '2-digit' }).format(date),
  }
}

const referralViews = ['Incoming', 'Referred', 'Accepted', 'Online Doctors']
const emptyFilters = { search: '', date: '', facility: '', department: '', barangay: '', status: '' }

function referralView(item) {
  if (item.status === 'accepted') return 'Accepted'
  if (['pending', 'seen'].includes(item.status)) return item.assignedDoctorId ? 'Referred' : 'Incoming'
  return null
}

function useOnlineDoctors() {
  const [staff, setStaff] = useState(null)
  const [message, setMessage] = useState('Loading online doctors…')
  useEffect(() => {
    let active = true
    async function refresh() {
      try {
        const [presence, doctors] = await Promise.all([fetchOnlineUsers(), fetchDoctors()])
        if (!active) return
        const onlineIds = new Set(presence.staff.map((person) => person.id))
        const online = doctors.filter((doctor) => onlineIds.has(doctor.id))
        setStaff(online)
        setMessage(online.length ? '' : 'No doctors are currently online.')
      } catch {
        if (active) {
          setStaff(null)
          setMessage('Unable to load online doctors.')
        }
      }
    }
    refresh()
    const timer = window.setInterval(refresh, 30000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  return { staff, message }
}

function OnlineDoctors({ staff, message }) {
  return <section className="opd-referral-content" aria-label="Online Doctors">
    <h2 className="cho-incoming-title">Online Doctors</h2>
    {message ? <p role="status">{message}</p> : <div className="bhc-scroll-cards" role="region" aria-label="Online doctors list" tabIndex={0}>
      <ul>{staff.map((doctor) => (
        <li key={doctor.id}><strong>{doctor.name}</strong> · {doctor.specialty || doctor.facility}</li>
      ))}</ul>
    </div>}
  </section>
}

function ReferralVitals({ referral, onSaved }) {
  const showSuccessToast = useSuccessToast()
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const canRecord = !['completed', 'cancelled', 'rejected'].includes(referral.status)

  async function save(event) {
    event.preventDefault()
    if (saving) return
    const form = event.currentTarget
    setSaving(true)
    setError('')
    try {
      const reading = await recordReferralVitals(referral.backendId, Object.fromEntries(new FormData(form)))
      onSaved(referral.backendId, reading)
      form.reset()
      showSuccessToast('OPD vital signs recorded.')
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to record OPD vital signs.'))
    } finally {
      setSaving(false)
    }
  }

  return <>
    <VitalSignHistory referral={referral} source="bhc" />
    {canRecord && (
      <OPDVitalSignForm onSubmit={save}>
        <div className="opd-sheet-vital-actions">
          {error && <p role="alert">{error}</p>}
          <button className="mc-modal-button mc-modal-primary" type="submit" disabled={saving}>
            {saving ? 'Saving…' : 'Save OPD Vital Signs'}
          </button>
        </div>
      </OPDVitalSignForm>
    )}
    <VitalSignHistory referral={referral} source="opd" />
  </>
}

function CHOIncomingReferrals({ onReferralAccepted }) {
  const showSuccessToast = useSuccessToast()
  const onlineDoctors = useOnlineDoctors()
  const [view, setView] = useState('Incoming')
  const [incomingItems, setIncomingItems] = useState([])
  const [doctorUsers, setDoctorUsers] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [incomingError, setIncomingError] = useState('')
  const [filters, setFilters] = useState(emptyFilters)
  const [selectedForm, setSelectedForm] = useState(null)
  const [selectedAssignment, setSelectedAssignment] = useState(null)
  const [selectedDoctor, setSelectedDoctor] = useState('')
  const [assigningDoctor, setAssigningDoctor] = useState(false)
  const [assignedDoctors, setAssignedDoctors] = useState({})
  const [actionError, setActionError] = useState('')
  const results = useRef(null)
  const formDialog = useRef(null)
  const activeDialog = selectedAssignment ? 'assign' : selectedForm ? 'preview' : null

  useEffect(() => {
    if (!activeDialog) return
    const dialog = formDialog.current
    const opener = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      opener?.focus()
    }
  }, [activeDialog])

  useEffect(() => {
    let isMounted = true

    const loadIncomingReferrals = async () => {
      try {
        const backendIncoming = await fetchOpdReferrals()
        if (isMounted) {
          setIncomingItems(backendIncoming)
          setIncomingError('')
        }
      } catch {
        if (isMounted) {
          setIncomingError('Unable to load incoming referrals from the backend.')
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    loadIncomingReferrals()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    let isMounted = true

    const loadDoctors = async () => {
      try {
        const doctors = await fetchDoctors()
        if (isMounted) {
          setDoctorUsers(doctors)
        }
      } catch {
        if (isMounted) {
          setDoctorUsers([])
        }
      }
    }

    loadDoctors()

    return () => {
      isMounted = false
    }
  }, [])

  const facilities = [...new Set(incomingItems.map((item) => item.barangay))]
  const statuses = [...new Set(incomingItems.map((item) => item.status))]

  const filteredIncomingItems = useMemo(() => {
    const searchText = filters.search.trim().toLowerCase()

    return incomingItems.filter((item) => {
      if (referralView(item) !== view) return false
      const matchesSearch =
        !searchText ||
        [item.id, item.code, item.patient, item.source, item.referredBy, item.barangay, item.department, item.status]
          .some((value) => String(value).toLowerCase().includes(searchText))
      const matchesDate = !filters.date || item.time?.slice(0, 10) === filters.date

      return (
        matchesSearch &&
        matchesDate &&
        (!filters.barangay || item.barangay === filters.barangay) &&
        (!filters.department || item.department === filters.department) &&
        (!filters.status || item.status === filters.status)
      )
    })
  }, [filters, incomingItems, view])

  const scrollToStart = () => {
    if (results.current) results.current.scrollTop = 0
  }

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
    scrollToStart()
  }

  const openAssignment = (item) => {
    if (!hasCompleteOpdVitals(item)) return
    setActionError('')
    setSelectedAssignment(item)
    setSelectedDoctor(String(item.assignedDoctorId || ''))
  }

  const closeAssignment = () => {
    if (assigningDoctor) return
    setSelectedAssignment(null)
    setActionError('')
  }

  const handleViewForm = async (item) => {
    setSelectedForm(item)

    if (referralView(item) !== 'Incoming' || item.status !== 'pending') return

    try {
      await updateReferral(item.backendId, { status: 'seen' })
      setIncomingItems((currentItems) =>
        currentItems.map((currentItem) =>
          currentItem.backendId === item.backendId ? { ...currentItem, status: 'seen' } : currentItem,
        ),
      )
      setSelectedForm((currentForm) =>
        currentForm?.backendId === item.backendId ? { ...currentForm, status: 'seen' } : currentForm,
      )
      setActionError('')
    } catch {
      setActionError('Unable to mark this referral as seen.')
    }
  }

  const scanReferral = async (code, signal) => {
    if (!/^REF-0*[1-9][0-9]*$/.test(code)) return 'Scan a medical referral stub with a REF code.'
    let refreshed
    try {
      refreshed = await fetchOpdReferrals()
    } catch {
      return 'Unable to refresh referrals. Check your connection and try again.'
    }
    if (signal.aborted) return
    setIncomingItems(refreshed)
    setIncomingError('')
    const item = refreshed.find((referral) => referral.code === code)
    if (!item) return 'No medical referral matched this code.'
    const nextView = referralView(item)
    if (nextView) {
      setView(nextView)
      setFilters({ ...emptyFilters, search: code })
      scrollToStart()
    }
    void handleViewForm(item)
  }

  const getAvailableDoctors = (specialty) => {
    const doctorSpecialty = specialtyAliases[specialty] || specialty
    const specialtyDoctors = doctorUsers.filter(
      (doctor) => String(doctor.name || '').trim().toLowerCase() !== 'doctor' && (!doctor.specialty || doctor.specialty === specialty || doctor.specialty === doctorSpecialty),
    )

    if (specialtyDoctors.length > 0) return specialtyDoctors

    return []
  }

  const handleAssignDoctor = async (event) => {
    event.preventDefault()

    if (!selectedAssignment || !selectedDoctor || assigningDoctor || !hasCompleteOpdVitals(selectedAssignment)) return

    const availableDoctors = getAvailableDoctors(selectedAssignment.specialty)
    const doctor = availableDoctors.find((item) => String(item.userId) === selectedDoctor)
    const payload = {
      status: 'pending',
      specialty: selectedAssignment.specialty,
    }

    if (selectedDoctor) {
      payload.assigned_doctor = Number(selectedDoctor)
    }

    setAssigningDoctor(true)
    setActionError('')
    try {
      const updatedReferral = await updateReferral(selectedAssignment.backendId, payload)
      setIncomingItems((currentItems) =>
        currentItems.map((item) => item.backendId === selectedAssignment.backendId
          ? { ...item, status: updatedReferral.status, assignedDoctorId: updatedReferral.assignedDoctorId, assignedDoctor: updatedReferral.assignedDoctor || doctor?.name || 'Unassigned' }
          : item),
      )
      onReferralAccepted?.(updatedReferral)
      setActionError('')
    } catch (error) {
      setActionError(getApiErrorMessage(error, 'Unable to connect this incoming referral to a doctor.'))
      return
    } finally {
      setAssigningDoctor(false)
    }

    setAssignedDoctors((currentAssignments) => ({
      ...currentAssignments,
      [selectedAssignment.id]: doctor?.name || selectedDoctor,
    }))
    showSuccessToast(`${doctor?.name || 'The selected doctor'} was assigned to ${selectedAssignment.patient}.`)
    setSelectedAssignment(null)
    setSelectedForm(null)
    setSelectedDoctor('')
  }

  const availableDoctors = selectedAssignment ? getAvailableDoctors(selectedAssignment.specialty) : []

  return (
    <div className="opd-referral-workspace">
      <div className="cho-page-heading">
        <div>
          <span>Referral</span>
          <h1>Incoming Referrals</h1>
          <p>Review incoming patients referred to the City Health Office.</p>
        </div>
      </div>

      <nav className="opd-list-tabs" aria-label="Referral navigation">
        {referralViews.map((name) => (
          <button key={name} type="button" aria-pressed={view === name} onClick={() => { setView(name); scrollToStart() }}>
            {name}<span>{name === 'Online Doctors'
              ? onlineDoctors.staff?.length ?? '–'
              : isLoading || incomingError ? '–' : incomingItems.filter((item) => referralView(item) === name).length}</span>
          </button>
        ))}
      </nav>
      {view === 'Online Doctors' ? <OnlineDoctors {...onlineDoctors} /> : <>
        <BHCFilterToolbar
          placeholder="Code, Firstname, Lastname"
          searchLabel="Search incoming referrals"
          value={filters.search}
          onSearch={(value) => updateFilter('search', value)}
          active={Boolean(filters.date || filters.barangay || filters.status)}
          actions={<ReferralQrScanner onScan={scanReferral} />}
        >
          <label>
            <span>Date</span>
            <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
          </label>
          <label>
            <span>Barangay</span>
            <select value={filters.barangay} onChange={(event) => updateFilter('barangay', event.target.value)}>
              <option value="">All Barangay</option>
              {facilities.map((barangay) => (
                <option key={barangay}>{barangay}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Status</span>
            <select value={filters.status} onChange={(event) => updateFilter('status', event.target.value)}>
              <option value="">All Status</option>
              {statuses.map((status) => (
                <option key={status}>{status}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            onClick={() => {
              setFilters(emptyFilters)
              scrollToStart()
            }}
          >
            <Filter size={14} aria-hidden="true" />
            Reset
          </button>

        </BHCFilterToolbar>

        <section className="opd-referral-content">
          <div ref={results} className="bhc-scroll-cards" role="region" aria-label={`${view} referral cards`} tabIndex={0}>
            {actionError && !selectedAssignment && (
              <article className="bhc-referral-empty">
                <AlertTriangle size={18} />
                <div>
                  <h2>Referral connection failed</h2>
                  <p>{actionError}</p>
                </div>
              </article>
            )}
            {isLoading ? (
              <article className="bhc-referral-empty">
                <AlertTriangle size={18} />
                <div>
                  <h2>Loading incoming referrals</h2>
                  <p>Fetching BHC referrals by barangay from the backend.</p>
                </div>
              </article>
            ) : incomingError ? (
              <article className="bhc-referral-empty">
                <AlertTriangle size={18} />
                <div>
                  <h2>Unable to load incoming referrals</h2>
                  <p>{incomingError}</p>
                </div>
              </article>
            ) : filteredIncomingItems.length > 0 ? (
              <div className="opd-referral-table opd-incoming-referral-table" role="table" aria-label={`${view} referrals`}>
                <BHCListHeader columns={['Patient', 'Source', 'Date & Time', 'Status', 'Actions']} />
                {filteredIncomingItems.map((item) => {
                  const recordedAt = formatRecordedDateTime(item.time)
                  return (
                    <article className="opd-referral-card" key={item.id} role="row">
                      <div className="opd-referral-card-identity" role="cell">
                        <span className="opd-list-avatar" aria-hidden="true"><UserRound size={20} strokeWidth={1.8} /></span>
                        <div>
                          <h3>{item.patient}</h3>
                          <p>{item.code}</p>
                          <p className="opd-referral-demographics">{item.sex} · {item.age} · {item.department}</p>
                          {assignedDoctors[item.id] && <p>Assigned Doctor: {assignedDoctors[item.id]}</p>}
                        </div>
                      </div>
                      <div className="opd-referral-cell" role="cell">
                        <span className="opd-referral-cell-label">Source</span>
                        <span>{String(item.source || 'Source facility not recorded').replace(/\s+barangay health center$/i, ' BHC')}</span>
                      </div>
                      <div className="opd-referral-cell" role="cell">
                        <span className="opd-referral-cell-label">Date &amp; Time</span>
                        {recordedAt ? (
                          <time className="opd-incoming-recorded-at" dateTime={item.time}>
                            <span><CalendarDays size={14} aria-hidden="true" />{recordedAt.date}</span>
                            <span><Clock size={14} aria-hidden="true" />{recordedAt.time}</span>
                          </time>
                        ) : 'Not recorded'}
                      </div>
                      <div className="opd-referral-cell" role="cell">
                        <span className="opd-referral-cell-label">Status</span>
                        <StatusBadge status={item.status} />
                      </div>
                      <div className="opd-referral-card-actions" role="cell">
                        <button className="request-view-button" type="button" aria-haspopup="dialog" onClick={() => handleViewForm(item)}>
                          <Eye size={14} aria-hidden="true" />View Form
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            ) : (
              <article className="bhc-referral-empty">
                <AlertTriangle size={18} />
                <div>
                  <h2>No {view.toLowerCase()} referrals found</h2>
                  <p>Records matching this view and your filters will appear here.</p>
                </div>
              </article>
            )}
          </div>
        </section>
      </>}

      {activeDialog === 'preview' && (
          <dialog ref={formDialog} className="mc-modal mc-modal-workflow opd-medical-sheet-modal" aria-labelledby="opd-form-title" onCancel={(event) => { event.preventDefault(); setSelectedForm(null) }}>
            <header className="mc-modal-header">
              <div><h2 id="opd-form-title">{selectedForm.isWalkIn ? 'Walk-in Visit' : 'Medical Referral Form'}</h2><p>{selectedForm.isWalkIn ? 'Outpatient Department' : 'Barangay Health Center to City Health Office'}</p></div>
              <button className="mc-modal-close" type="button" autoFocus aria-label="Close referral form" onClick={() => setSelectedForm(null)}>
                <X size={18} />
              </button>
            </header>

            <div className="mc-modal-scroll mc-modal-workflow-grid opd-medical-sheet">
              <div className="mc-modal-workflow-full opd-sheet-identification"><div><span>Referral Reference</span><strong>{selectedForm.code}</strong></div><div><span>Recorded Time &amp; Date</span><strong>{selectedForm.time ? new Date(selectedForm.time).toLocaleString('en-PH') : 'Not recorded'}</strong></div><div><span>Status</span><StatusBadge status={selectedForm.status || 'Not recorded'} /></div></div>

              <div className="mc-modal-workflow-column">
                <section className="opd-sheet-section"><h3>Patient Particulars</h3><dl className="opd-sheet-fields"><div className="opd-sheet-wide"><dt>Patient Name</dt><dd>{selectedForm.patient}</dd></div><div><dt>Age</dt><dd>{selectedForm.age}</dd></div><div><dt>Sex</dt><dd>{selectedForm.sex || 'Not recorded'}</dd></div><div className="opd-sheet-wide"><dt>Barangay</dt><dd>{selectedForm.barangay || 'Not recorded'}</dd></div></dl></section>
                <section className="opd-sheet-section"><h3>Referral Information</h3><dl className="opd-sheet-fields"><div><dt>Referring Facility</dt><dd>{selectedForm.source}</dd></div><div><dt>Receiving Office</dt><dd>City Health Office</dd></div><div><dt>Specialty</dt><dd>{selectedForm.specialty}</dd></div><div><dt>Receiving Department</dt><dd>{selectedForm.department}</dd></div><div><dt>Assigned Doctor</dt><dd>{selectedForm.assignedDoctor || 'Unassigned'}</dd></div><div className="opd-sheet-wide"><dt>Chief Complaint / Reason for Referral</dt><dd>{selectedForm.chiefComplaint}</dd></div></dl></section>
              </div>

              <div className="mc-modal-workflow-column">
                <ReferralVitals key={selectedForm.backendId} referral={selectedForm} onSaved={(id, reading) => {
                  setIncomingItems((items) => items.map((item) => item.backendId === id ? addReferralVitalSign(item, reading) : item))
                  setSelectedForm((item) => item?.backendId === id ? addReferralVitalSign(item, reading) : item)
                }} />
                <div className="opd-sheet-support">
                  <section className="opd-sheet-section"><h3>eKonsult / BHS Profile</h3><dl className="opd-sheet-fields"><div><dt>First eKonsult Encounter</dt><dd>{selectedForm.ekonsultEncounter}</dd></div><div><dt>Visit Number</dt><dd>{selectedForm.visitNumber}</dd></div><div><dt>Profiled at BHS</dt><dd>{selectedForm.profiledAtBhs}</dd></div></dl></section>
                  <section className="opd-sheet-section"><h3>Referring Personnel</h3><dl className="opd-sheet-fields"><div><dt>Referred By</dt><dd>{selectedForm.referredBy}</dd></div><div><dt>Referring Facility</dt><dd>{selectedForm.source}</dd></div></dl></section>
                </div>
              </div>
              <p className="mc-modal-workflow-full opd-sheet-note">Patient is referred for evaluation by the receiving department and assigned doctor. Values shown are from the recorded referral.</p>
            </div>
            <footer className="mc-modal-actions">
              {view === 'Incoming' && !selectedForm.assignedDoctorId && !hasCompleteOpdVitals(selectedForm) && (
                <p className="opd-sheet-note">Record all OPD vital signs before assigning a doctor.</p>
              )}
              <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setSelectedForm(null)}>Close</button>
              {view === 'Incoming' && !selectedForm.assignedDoctorId && (
                <button className="mc-modal-button mc-modal-primary" type="button" aria-haspopup="dialog"
                  disabled={!hasCompleteOpdVitals(selectedForm)} onClick={() => openAssignment(selectedForm)}>
                  <UserCheck size={15} aria-hidden="true" />Assign Doctor
                </button>
              )}
            </footer>
          </dialog>
      )}

      {activeDialog === 'assign' && (
        <dialog ref={formDialog} className="mc-modal mc-modal-workflow opd-assign-doctor-dialog" aria-labelledby="opd-assign-title" onCancel={(event) => { event.preventDefault(); closeAssignment() }}>
          <header className="mc-modal-header">
            <h2 id="opd-assign-title">Assign Doctors</h2>
            <button className="mc-modal-close" type="button" autoFocus disabled={assigningDoctor} aria-label="Close assign doctor form" onClick={closeAssignment}>
              <X size={18} aria-hidden="true" />
            </button>
          </header>

          <form id="opd-assign-doctor-form" className="mc-modal-form mc-modal-scroll mc-modal-workflow-grid opd-assign-doctor-form" onSubmit={handleAssignDoctor}>
            <section className="mc-modal-panel mc-modal-workflow-column">
              <h3 className="mc-modal-panel-heading">Patient</h3>
              <div className="opd-assignment-patient-summary">
                <strong>{selectedAssignment.patient}</strong>
                <span>{selectedAssignment.code} · {selectedAssignment.source}</span>
              </div>
              <label>
                <span>Specialty</span>
                <select value={selectedAssignment.specialty} disabled={assigningDoctor} onChange={(event) => {
                  setSelectedAssignment((current) => ({ ...current, specialty: event.target.value }))
                  setSelectedDoctor('')
                  setActionError('')
                }}>
                  {[...new Set([selectedAssignment.specialty, ...Object.keys(specialtyAliases), ...Object.values(specialtyAliases), ...doctorUsers.map((doctor) => doctor.specialty)].filter(Boolean))].map((specialty) => <option key={specialty}>{specialty}</option>)}
                </select>
              </label>
            </section>

            <section className="mc-modal-panel mc-modal-workflow-column">
              <h3 className="mc-modal-panel-heading" id="opd-available-doctors">Available Doctors</h3>
              {availableDoctors.length ? (
                <fieldset className="opd-doctor-options" aria-labelledby="opd-available-doctors" disabled={assigningDoctor}>
                  {availableDoctors.map((doctor) => (
                    <label key={doctor.userId}>
                      <input name="assignedDoctor" type="radio" value={doctor.userId} checked={selectedDoctor === String(doctor.userId)} onChange={(event) => setSelectedDoctor(event.target.value)} />
                      {doctor.name}
                    </label>
                  ))}
                </fieldset>
              ) : <p className="opd-assign-source">No doctors are configured for this specialty yet.</p>}
            </section>
          </form>

          <footer className="mc-modal-actions">
            {actionError && <p role="alert">{actionError}</p>}
            <button className="mc-modal-button mc-modal-secondary" type="button" disabled={assigningDoctor} onClick={closeAssignment}>Cancel</button>
            <button className="mc-modal-button mc-modal-primary" type="submit" form="opd-assign-doctor-form" disabled={assigningDoctor || !selectedDoctor}>
              <Check size={15} aria-hidden="true" />{assigningDoctor ? 'Assigning…' : 'Assign Doctor'}
            </button>
          </footer>
        </dialog>
      )}
    </div>
  )
}

export default CHOIncomingReferrals
