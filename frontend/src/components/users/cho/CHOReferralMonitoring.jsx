import StatusBadge from '../shared/StatusBadge'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Ambulance, Building2, CalendarDays, Eye, FileCheck2, FileText, Loader2, RotateCcw, Stethoscope, Tag, UserRound, Users } from 'lucide-react'
import { fetchStaffUsers } from '../../../services/users'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import ReferralProgress from '../shared/ReferralProgress'
import TrackChartDialog from '../shared/TrackChartDialog'
import './CHOReferralLayout.css'
import './CHODoctorAssignments.css'

const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-PH') : '—'

function ReferralCard({ item, onViewProgress }) {
  const submittedDate = formatDate(item.date)
  const diagnosis = item.consultationDetails?.[0]?.diagnosis || 'Awaiting findings'

  return (
    <article className="cho-referral-card">
      <div className="cho-referral-origin">
        <div className="track-chart-avatar" aria-hidden="true"><UserRound /></div>
        <div>
          <h2 title={item.patient}>{item.patient}</h2>
          <div className="cho-referral-line">
            <Building2 aria-hidden="true" />
            <span className="cho-referral-facility" title={item.referredFrom}>BHC: {item.referredFrom}</span>
          </div>
        </div>
      </div>
      <div className="cho-referral-cell cho-referral-details">
        <div className="cho-referral-line">
          <FileText aria-hidden="true" />
          <strong title={item.code}>{item.code}</strong>
        </div>
        <div className="cho-referral-line">
          <CalendarDays aria-hidden="true" />
          <span title={`Submitted: ${submittedDate}`}>Submitted: {item.date ? <time dateTime={item.date}>{submittedDate}</time> : submittedDate}</span>
        </div>
      </div>
      <div className="cho-referral-cell cho-referral-details">
        <div className="cho-referral-line">
          <UserRound aria-hidden="true" />
          <span title={item.assignedDoctor}>Doctor: <strong>{item.assignedDoctor}</strong></span>
        </div>
        <div className="cho-referral-line">
          <Tag aria-hidden="true" />
          <span title={item.specialty}>Specialty: {item.specialty}</span>
        </div>
      </div>
      <div className="cho-referral-cell cho-referral-line cho-referral-consultation">
        <Stethoscope aria-hidden="true" />
        <div>
          <span>Consultation</span>
          <strong title={diagnosis}>{diagnosis}</strong>
        </div>
      </div>
      <div className="cho-referral-cell cho-referral-actions">
        <StatusBadge status={item.status} />
        <button type="button" aria-haspopup="dialog" onClick={() => onViewProgress(item.id)}>
          <Eye size={14} aria-hidden="true" />View patient progress
        </button>
      </div>
    </article>
  )
}

function CHOReferralMonitoring({ referrals, initialView = 'referrals', onViewDoctor, initialDoctorId = '', syncError = '' }) {
  const view = initialView
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [doctorId, setDoctorId] = useState(initialDoctorId)
  const [doctorSpecialty, setDoctorSpecialty] = useState('')
  const [doctorStatus, setDoctorStatus] = useState('')
  const [doctors, setDoctors] = useState([])
  const [isLoadingDoctors, setIsLoadingDoctors] = useState(true)
  const [error, setError] = useState('')
  const [progressReferralId, setProgressReferralId] = useState(null)
  const progressReferral = progressReferralId == null ? null : referrals.find((item) => item.id === progressReferralId)
  const register = useRef(null)
  const scrollToStart = () => register.current?.scrollTo(0, 0)
  useEffect(() => {
    let active = true
    const load = async () => {
      try { const staff = await fetchStaffUsers(); if (active) { setDoctors(staff.filter((item) => item.role === 'doctor')); setError('') } }
      catch { if (active) setError('Unable to refresh the doctor directory. Referral records remain available.') }
      finally { if (active) setIsLoadingDoctors(false) }
    }
    load()
    const timer = window.setInterval(load, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  const doctorRows = useMemo(() => {
    const directory = new Map(doctors.map((doctor) => [doctor.userId, doctor]))
    referrals.forEach((item) => { if (item.assignedDoctorId && !directory.has(item.assignedDoctorId)) directory.set(item.assignedDoctorId, { userId: item.assignedDoctorId, name: item.assignedDoctor, specialty: item.specialty, status: 'Not in current directory' }) })
    return [...directory.values()].map((doctor) => {
      const assigned = referrals.filter((item) => item.assignedDoctorId === doctor.userId)
      return { ...doctor, assigned, patients: new Set(assigned.map((item) => item.patientId)).size, waiting: assigned.filter((item) => ['pending', 'seen'].includes(item.status)).length, accepted: assigned.filter((item) => item.status === 'accepted').length, completed: assigned.filter((item) => item.status === 'completed').length }
    })
  }, [doctors, referrals])
  const rows = referrals.filter((item) => (!status || item.status === status) && (!doctorId || String(item.assignedDoctorId) === doctorId) && [item.code, item.patient, item.assignedDoctor, item.barangay, item.specialty, item.referredFrom].some((value) => String(value).toLowerCase().includes(search.toLowerCase())))
  const doctorSpecialties = [...new Set(doctorRows.map((item) => item.specialty || 'General practice'))].sort()
  const doctorStatuses = [...new Set(doctorRows.map((item) => item.status))].sort()
  const filteredDoctors = doctorRows.filter((item) =>
    (!doctorSpecialty || (item.specialty || 'General practice') === doctorSpecialty) &&
    (!doctorStatus || item.status === doctorStatus) &&
    [item.name, item.specialty].some((value) => String(value || '').toLowerCase().includes(search.trim().toLowerCase())),
  )
  const stats = [['Total Referrals', referrals.length, Ambulance], ['Awaiting OPD Assignment', referrals.filter((item) => !item.assignedDoctorId && !['completed', 'cancelled'].includes(item.status)).length, Users], ['Under Consultation', referrals.filter((item) => item.status === 'accepted').length, Stethoscope], ['Completed', referrals.filter((item) => item.status === 'completed').length, FileCheck2]]
  return <div className={view === 'doctors' ? 'cho-referral-styled cho-doctor-assignments' : 'cho-referral-styled cho-referral-monitoring'}>
    <div className="cho-page-heading"><div><span>CHO Oversight · OPD & Doctors</span><h1>{view === 'doctors' ? 'Doctor Assignments' : 'Referral Monitoring'}</h1><p>{view === 'doctors' ? 'Monitor doctor workload, assigned patients, and consultation progress.' : 'Monitor OPD assignments, referral status, and patient progress.'}</p></div></div>
    {error && <p className="patient-alert" role="alert">{error}</p>}
    {syncError && <p className="patient-alert" role="alert">{syncError}</p>}
    <section className="cho-stats-grid cho-monitor-stats">{stats.map(([label, count, Icon]) => <article className="cho-stat-card" key={label}><div className="cho-stat-icon"><Icon size={24} /></div><span>{label}</span><strong>{count}</strong></article>)}</section>
    {view === 'doctors' ? (
      <>
        <BHCFilterToolbar
          placeholder="Search doctor or specialty"
          searchLabel="Search doctor assignments"
          value={search}
          onSearch={(value) => { setSearch(value); scrollToStart() }}
          active={Boolean(doctorSpecialty || doctorStatus)}
        >
          <label>
            <span>Specialty</span>
            <select value={doctorSpecialty} onChange={(event) => { setDoctorSpecialty(event.target.value); scrollToStart() }}>
              <option value="">All specialties</option>
              {doctorSpecialties.map((specialty) => <option key={specialty}>{specialty}</option>)}
            </select>
          </label>
          <label>
            <span>Account status</span>
            <select value={doctorStatus} onChange={(event) => { setDoctorStatus(event.target.value); scrollToStart() }}>
              <option value="">All statuses</option>
              {doctorStatuses.map((item) => <option key={item}>{item}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => { setSearch(''); setDoctorSpecialty(''); setDoctorStatus(''); scrollToStart() }}><RotateCcw size={14} aria-hidden="true" />Reset Filters</button>
        </BHCFilterToolbar>
        <p className="cho-doctor-results-count" role="status">{isLoadingDoctors ? 'Loading doctors…' : `Showing ${filteredDoctors.length} of ${doctorRows.length} doctors`}</p>
        <section ref={register} className="cho-doctor-register bhc-scroll-cards" aria-label="Doctor assignment results" tabIndex={0}>
          <div className="cho-doctor-list" role="table" aria-label="Doctor workload and assignments">
            <div className="cho-doctor-list-header" role="row">
              {['Doctor / Specialty', 'Assigned patients', 'Awaiting acceptance', 'In consultation', 'Completed', 'Status', 'Actions'].map((label) => <span role="columnheader" key={label}>{label}</span>)}
            </div>
            {isLoadingDoctors ? (
              <div className="cho-doctor-list-message" role="row"><span role="cell"><Loader2 size={17} className="cho-map-spin" aria-hidden="true" />Loading doctor assignments…</span></div>
            ) : filteredDoctors.length ? filteredDoctors.map((doctor) => (
              <article className="cho-doctor-list-row" key={doctor.userId} role="row">
                <div className="cho-doctor-list-identity" role="cell">
                  <span className="cho-doctor-list-avatar" aria-hidden="true"><UserRound size={21} strokeWidth={1.8} /></span>
                  <div><h2>{doctor.name}</h2><p>{doctor.specialty || 'General practice'}</p></div>
                </div>
                {[[doctor.patients, 'Assigned patients'], [doctor.waiting, 'Awaiting acceptance'], [doctor.accepted, 'In consultation'], [doctor.completed, 'Completed']].map(([count, label]) => (
                  <div className="cho-doctor-list-metric" role="cell" data-zero={count === 0} key={label}>
                    <small>{label}</small><strong>{count}</strong>
                  </div>
                ))}
                <div className="cho-doctor-list-status" role="cell"><StatusBadge status={doctor.status} /></div>
                <div className="cho-doctor-list-actions" role="cell">
                  <button type="button" className="request-view-button" aria-label={`View patients assigned to ${doctor.name}`} onClick={() => onViewDoctor(doctor.userId)}><Eye size={14} aria-hidden="true" />View Patients</button>
                </div>
              </article>
            )) : (
              <div className="cho-doctor-list-message" role="row"><span role="cell">{error ? 'No doctor records are available. Please try again shortly.' : 'No doctors match your search or filters.'}</span></div>
            )}
          </div>
        </section>
      </>
    ) : (
      <>
        <BHCFilterToolbar
          placeholder="Search patient, referral, doctor, or BHC"
          searchLabel="Search referral monitoring"
          value={search}
          onSearch={(value) => { setSearch(value); scrollToStart() }}
          active={Boolean(status || doctorId)}
        >
          <label>
            Status
            <select aria-label="Filter referral status" value={status} onChange={(event) => { setStatus(event.target.value); scrollToStart() }}>
              <option value="">All statuses</option>
              {['pending', 'seen', 'accepted', 'completed', 'rejected', 'cancelled'].map((item) => (
                <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>
              ))}
            </select>
          </label>
          <label>
            Assigned doctor
            <select aria-label="Filter assigned doctor" value={doctorId} onChange={(event) => { setDoctorId(event.target.value); scrollToStart() }}>
              <option value="">All doctors</option>
              {doctorRows.map((item) => <option key={item.userId} value={item.userId}>{item.name}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => { setStatus(''); setDoctorId(''); scrollToStart() }}>Reset Filters</button>
        </BHCFilterToolbar>
        <section ref={register} className="cho-referral-register bhc-scroll-cards" aria-label="Referral results" tabIndex={0}>
          <div className="cho-referral-grid">
            <div className="cho-referral-column-header" aria-hidden="true">
              <span>Patient &amp; Origin</span>
              <span>Referral Details</span>
              <span>Doctor / Specialty</span>
              <span>Consultation</span>
              <span>Status &amp; Action</span>
            </div>
            {rows.map((item) => <ReferralCard key={item.id} item={item} onViewProgress={setProgressReferralId} />)}
          </div>
          {!rows.length && <p role="status">No referral records match your filters.</p>}
        </section>
        {progressReferral && (
          <TrackChartDialog
            title={`Referral progress · ${progressReferral.code || progressReferral.id}`}
            patient={progressReferral.patient}
            className="cho-referral-progress-dialog"
            onClose={() => setProgressReferralId(null)}
          >
            <div className="cho-referral-progress-body">
              <div className="cho-referral-progress-status">
                Current status <StatusBadge status={progressReferral.status} />
              </div>
              <ReferralProgress referral={progressReferral} />
            </div>
          </TrackChartDialog>
        )}
      </>
    )}
  </div>
}
export default CHOReferralMonitoring
