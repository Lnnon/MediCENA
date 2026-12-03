import { useEffect, useId, useRef, useState } from 'react'
import { ArrowRight, UserCheck, X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { createWalkIn, isActiveWalkIn, updateReferral } from '../../../services/referrals'
import { referralSpecialties } from '../../../services/referralSpecialties'
import { fetchDoctors } from '../../../services/users'
import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import VitalSignHistory from '../shared/VitalSignHistory'
import { OPDVitalSignFields } from './OPDVitalSignForm'

export default function OPDWalkInDialog({ patient, initialVisit, onSaved, onClose }) {
  const dialog = useRef(null)
  const assignDoctor = useRef(null)
  const titleId = useId()
  const formId = useId()
  const [visit, setVisit] = useState(initialVisit)
  const [doctors, setDoctors] = useState(null)
  const [doctorError, setDoctorError] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const showSuccessToast = useSuccessToast()
  const canAssign = visit && isActiveWalkIn(visit) && !visit.assignedDoctorId

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  useEffect(() => {
    if (!canAssign) return undefined
    let active = true
    fetchDoctors()
      .then((items) => { if (active) setDoctors(items.filter((item) => item.userId)) })
      .catch(() => { if (active) setDoctorError('Unable to load doctors. Reopen the visit to try again.') })
    return () => { active = false }
  }, [canAssign])

  useEffect(() => {
    if (canAssign && doctors?.length) assignDoctor.current?.focus()
  }, [canAssign, doctors])

  const submit = async (event) => {
    event.preventDefault()
    if (saving || (visit && !canAssign)) return
    const form = new FormData(event.currentTarget)
    setSaving(true)
    setError('')
    try {
      let saved
      if (visit) {
        saved = await updateReferral(visit.id, { assigned_doctor: Number(form.get('doctor')) })
        showSuccessToast('Doctor assigned to walk-in visit.')
      } else {
        const intake = await createWalkIn(patient.id, form)
        saved = intake.visit
        if (intake.alreadyStarted) showSuccessToast('Opened the patient’s ongoing walk-in visit.')
      }
      setVisit(saved)
      onSaved(saved)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, visit ? 'Unable to assign the doctor.' : 'Unable to save the walk-in visit.'))
    } finally {
      setSaving(false)
    }
  }

  const title = visit ? (canAssign ? 'Assign Doctor' : 'Walk-in Visit') : 'Start Walk-in'
  const visitStatus = visit?.assignedDoctorId && ['pending', 'seen'].includes(visit.status) ? 'Assigned' : visit?.status

  return <dialog ref={dialog} className="mc-modal mc-modal-workflow opd-walk-in-dialog" aria-labelledby={titleId} aria-busy={saving}
    onCancel={(event) => { event.preventDefault(); if (!saving) onClose() }}>
    <header className="mc-modal-header">
      <div>
        <span>Outpatient Department</span>
        <h2 id={titleId}>{title}</h2>
        <p>{patient.name}{visit ? ` · ${visit.code}` : ''}</p>
      </div>
      <button type="button" className="mc-modal-close" aria-label="Close walk-in visit" disabled={saving} onClick={onClose}><X size={18} /></button>
    </header>
    <form id={formId} key={visit ? 'visit' : 'intake'} className="mc-modal-form mc-modal-scroll mc-modal-workflow-grid" onSubmit={submit}>
      {visit ? <>
        <section className="mc-modal-panel opd-walk-in-summary">
          <h3 className="mc-modal-panel-heading">Visit Details</h3>
          <dl>
            <div><dt>Reason for Visit</dt><dd>{visit.chiefComplaint}</dd></div>
            <div><dt>Specialty</dt><dd>{visit.specialty}</dd></div>
            <div><dt>Assigned Doctor</dt><dd>{visit.assignedDoctor}</dd></div>
            <div><dt>Status</dt><dd><StatusBadge status={visitStatus} /></dd></div>
          </dl>
        </section>
        <div className="mc-modal-workflow-column">
          {canAssign && <section className="mc-modal-panel mc-modal-workflow-column">
            <h3 className="mc-modal-panel-heading">Doctor Assignment</h3>
            <label>
              <span>Doctor *</span>
              <select ref={assignDoctor} name="doctor" required disabled={saving || !doctors?.length} defaultValue="">
                <option value="">{doctorError ? 'Doctor list unavailable' : !doctors ? 'Loading doctors…' : doctors.length ? 'Select a doctor' : 'No active doctors available'}</option>
                {doctors?.map((doctor) => <option key={doctor.userId} value={doctor.userId}>{doctor.name}{doctor.specialty ? ` · ${doctor.specialty}` : ''}</option>)}
              </select>
            </label>
            {doctorError && <p role="alert">{doctorError}</p>}
          </section>}
          <VitalSignHistory referral={visit} source="opd" />
        </div>
      </> : <>
        <section className="mc-modal-panel mc-modal-workflow-column">
          <h3 className="mc-modal-panel-heading">Visit Details</h3>
          <label><span>Reason for Visit *</span><textarea name="reason" required maxLength={1000} /></label>
          <label><span>Specialty *</span>
            <select name="specialty" required defaultValue="">
              <option value="">Select a specialty</option>
              {referralSpecialties.map((specialty) => <option key={specialty}>{specialty}</option>)}
            </select>
          </label>
        </section>
        <section className="mc-modal-panel mc-modal-workflow-column opd-vital-sign-form">
          <h3 className="mc-modal-panel-heading">OPD Vital Signs</h3>
          <OPDVitalSignFields />
        </section>
      </>}
    </form>
    <footer className="mc-modal-actions">
      {error && <p role="alert">{error}</p>}
      <button className="mc-modal-button mc-modal-secondary" type="button" disabled={saving} onClick={onClose}>{visit ? 'Close' : 'Cancel'}</button>
      {(!visit || canAssign) && <button className="mc-modal-button mc-modal-primary" type="submit" form={formId}
        disabled={saving || (canAssign && !doctors?.length)}>
        {visit ? <UserCheck size={16} /> : <ArrowRight size={16} />}
        {saving ? 'Saving…' : visit ? 'Assign Doctor' : 'Next'}
      </button>}
    </footer>
  </dialog>
}
