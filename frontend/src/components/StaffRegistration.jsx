import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, ClipboardPlus, HeartPulse, IdCard, LockKeyhole, Phone, Pill, Save, Stethoscope, UserPlus, UserRound, Users } from 'lucide-react'
import api from '../api'
import { getApiErrorMessage } from '../services/apiErrors'
import { splitStaffName } from '../services/idOcr'
import { referralSpecialties } from '../services/referralSpecialties'
import { fetchLucenaBarangays } from '../services/users'
import {
  clearStaffRegistrationDraft, createStaffDraftId, loadStaffRegistrationPhotos, readStaffRegistrationDraft,
  resumeStaffRegistrationStep, saveStaffRegistrationDraft, saveStaffRegistrationPhotos,
} from '../services/staffRegistrationDraft'
import PasswordInput from './PasswordInput'
import AuthBrand from './AuthBrand'
import StaffIdCapture from './StaffIdCapture'
import FacePhotoCapture from './FacePhotoCapture'
import SearchableReferralSelect from './users/shared/SearchableReferralSelect'
import './StaffRegistration.css'

const roles = [
  { id: 'pharmacist', label: 'Pharmacist', icon: Pill, color: 'green', description: 'Manage medicine inventory, requests, and distribution.' },
  { id: 'opd', label: 'OPD Personnel', icon: ClipboardPlus, color: 'blue', description: 'Handle outpatient registration, records, and consultation support.' },
  { id: 'bhc', label: 'Barangay Health Nurse', icon: HeartPulse, color: 'purple', description: 'Provide primary health services, patient referrals, and health monitoring at the BHC.' },
  { id: 'doctor', label: 'Doctor', icon: Stethoscope, color: 'pink', description: 'Conduct consultations, manage patient care, and update medical records.' },
]
const steps = ['Select Role', 'Face Photo', 'Verify CHO ID', 'Personal Information']
const emptyDetails = {
  first_name: '', middle_initial: '', last_name: '', staff_id_number: '', office: '',
  barangay_designation: '', specialty: '', other_specialty: '',
  contact_number: '', email: '', username: '',
}
const specialtyOptions = referralSpecialties.map((value) => ({ value, label: value }))

function readDraft() {
  try {
    const draft = readStaffRegistrationDraft()
    const { full_name: fullName, ...details } = draft.details || {}
    if (fullName && !details.first_name) Object.assign(details, splitStaffName(fullName))
    if (details.specialty && !referralSpecialties.includes(details.specialty)) {
      details.other_specialty = details.specialty
      details.specialty = 'Other'
    }
    return { ...draft, details }
  } catch {
    return {}
  }
}

function Field({ name, label, details, onChange, required = true, ...props }) {
  return (
    <label className="registration-field">
      <span>{label}{required && <span aria-hidden="true"> *</span>}</span>
      <input name={name} required={required} value={details[name]} onChange={(event) => onChange(name, event.target.value)} {...props} />
    </label>
  )
}

export default function StaffRegistration({ onBack }) {
  const [initialDraft] = useState(readDraft)
  const [draftId] = useState(() => initialDraft.id || createStaffDraftId())
  const [restoringDraft, setRestoringDraft] = useState(Boolean(initialDraft.id))
  const [savingPhotos, setSavingPhotos] = useState(false)
  const [photoSaveError, setPhotoSaveError] = useState('')
  const [role, setRole] = useState(initialDraft.role || '')
  const [details, setDetails] = useState(() => ({ ...emptyDetails, ...initialDraft.details }))
  const [step, setStep] = useState(() => resumeStaffRegistrationStep(initialDraft))
  const [photo, setPhoto] = useState(null)
  const [facePhoto, setFacePhoto] = useState(null)
  const [faceBusy, setFaceBusy] = useState(false)
  const [detectedPosition, setDetectedPosition] = useState(initialDraft.detectedPosition || '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [reading, setReading] = useState(false)
  const [barangays, setBarangays] = useState([])
  const [barangayError, setBarangayError] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitted, setSubmitted] = useState('')
  const selectedRole = roles.find((item) => item.id === role)

  useEffect(() => {
    if (!initialDraft.id) return undefined
    let active = true
    loadStaffRegistrationPhotos(draftId).then((photos) => {
      if (!active) return
      setPhoto(photos.photo || null)
      setFacePhoto(photos.facePhoto || null)
      setStep(resumeStaffRegistrationStep(initialDraft, photos))
      setNotice('Your registration progress was restored. Review your photos and details before continuing. Re-enter your passwords if needed.')
    }).catch(() => {
      if (active) setNotice('Your details were restored. Please add your photos again to continue.')
    }).finally(() => {
      if (active) setRestoringDraft(false)
    })
    return () => { active = false }
  }, [draftId, initialDraft])

  useEffect(() => {
    if (restoringDraft || submitted) return undefined
    const persist = () => saveStaffRegistrationDraft({ id: draftId, role, step, details, detectedPosition })
    persist()
    // Save before a mobile browser freezes or discards the tab for the camera app.
    document.addEventListener('visibilitychange', persist)
    window.addEventListener('pagehide', persist)
    return () => {
      document.removeEventListener('visibilitychange', persist)
      window.removeEventListener('pagehide', persist)
    }
  }, [draftId, role, step, details, detectedPosition, restoringDraft, submitted])

  useEffect(() => {
    if (restoringDraft || submitted) return undefined
    let active = true
    saveStaffRegistrationPhotos(draftId, { facePhoto, photo }).then(() => {
      if (active) { setSavingPhotos(false); setPhotoSaveError('') }
    }).catch(() => {
      if (active) {
        setSavingPhotos(false)
        setPhotoSaveError('Your browser could not save the photos for recovery. Keep this tab open; you may need to select them again if the page reloads.')
      }
    })
    return () => { active = false }
  }, [draftId, facePhoto, photo, restoringDraft, submitted])

  const acceptFacePhoto = (file) => { if (file !== facePhoto) setSavingPhotos(true); setFacePhoto(file) }
  const acceptIdPhoto = (file) => { if (file !== photo) setSavingPhotos(true); setPhoto(file) }

  useEffect(() => {
    if (role !== 'bhc' || step !== 3) return undefined
    let active = true
    fetchLucenaBarangays().then((items) => {
      if (active) {
        setBarangays(items)
        setBarangayError('')
      }
    }).catch(() => {
      if (active) setBarangayError('Unable to load barangays. Go back and return to this step to try again.')
    })
    return () => { active = false }
  }, [role, step])

  const goToStep = (next) => {
    setError('')
    setNotice('')
    setStep(next)
    window.scrollTo(0, 0)
  }

  const update = (key, value) => setDetails((current) => ({
    ...current, [key]: key === 'middle_initial' ? value.replace(/[^\p{L}]/gu, '').toUpperCase().slice(0, 1) : value,
  }))
  const field = { details, onChange: update }

  function saveDraft() {
    const saved = saveStaffRegistrationDraft({ id: draftId, role, step, details, detectedPosition })
    setNotice(saved ? 'Draft saved in this browser tab. Your step, details, and saved photos will be restored. Re-enter your passwords when you return.'
      : 'This browser did not allow the draft to be saved.')
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }
    if (!facePhoto) {
      setError('Go back to Face Photo and capture or upload your photo.')
      return
    }
    if (!photo) {
      setError('Go back to Verify CHO ID and upload your staff ID.')
      return
    }
    const { other_specialty: otherSpecialty, ...values } = details
    const form = new FormData()
    for (const [name, value] of Object.entries(values)) form.set(name, value)
    form.set('specialty', details.specialty === 'Other' ? otherSpecialty : details.specialty)
    form.set('role', role)
    form.set('password', password)
    form.set('confirm_password', confirmPassword)
    form.set('id_photo', photo)
    form.set('face_photo', facePhoto)
    setSubmitting(true)
    try {
      const { data } = await api.post('auth/register-staff/', form)
      setSubmitted(data.detail)
      setPassword('')
      setConfirmPassword('')
      setPhoto(null)
      setFacePhoto(null)
      void clearStaffRegistrationDraft(draftId).catch(() => {})
      window.scrollTo(0, 0)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to submit your application. Please try again.'))
    } finally {
      setSubmitting(false)
    }
  }

  if (submitted) return (
    <main className="auth-page login-page registration-page">
      <section className="auth-card registration-shell registration-confirmation" aria-labelledby="registration-title">
        <AuthBrand />
        <Check size={38} />
        <h1 id="registration-title">Application Submitted</h1>
        <p role="status">{submitted}</p>
        <button className="registration-primary" type="button" onClick={onBack}>Back to Sign In</button>
      </section>
    </main>
  )

  if (restoringDraft) return (
    <main className="auth-page login-page registration-page">
      <section className="auth-card registration-shell" aria-busy="true"><AuthBrand /><p role="status">Restoring your registration…</p></section>
    </main>
  )

  return (
    <main className="auth-page login-page registration-page">
      <section className="auth-card registration-shell" aria-labelledby="registration-title">
        <header className="registration-heading"><AuthBrand /><h1 id="registration-title">Sign Up</h1><p>Create a staff account to access MediCena.</p></header>
        <ol className="registration-steps" aria-label="Registration progress">
          {steps.map((label, index) => (
            <li key={label} className={index <= step ? 'is-reached' : undefined} aria-current={index === step ? 'step' : undefined}>
              <span>{index < step ? <Check size={21} aria-label="Complete" /> : index + 1}</span>
              <strong>{label}</strong>
            </li>
          ))}
        </ol>

        {step === 0 && (
          <fieldset className="registration-panel">
            <legend className="registration-sr-only">Select Your Role</legend>
            <div className="registration-section-title"><Users /><div><h2>Select Your Role</h2><p>Choose the role that matches your position at the City Health Office or a Barangay Health Center.</p></div></div>
            <div className="registration-roles">
              {roles.map(({ id, label, icon: Icon, color, description }) => (
                <label className="registration-role" key={id}>
                  <input type="radio" name="role" value={id} checked={role === id} onChange={() => setRole(id)} />
                  <span className={color}><Icon size={35} /></span>
                  <strong>{label}</strong>
                  <span>{description}</span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        {step === 1 && (
          <section className="registration-panel">
            <div className="registration-section-title"><UserRound /><div><h2>Face Photo</h2><p>Capture or upload a face photo for your staff application.</p></div></div>
            <FacePhotoCapture photo={facePhoto} onPhoto={acceptFacePhoto} onBusyChange={setFaceBusy} disabled={savingPhotos} />
          </section>
        )}

        {step === 2 && (
          <section className="registration-panel">
            <div className="registration-section-title"><IdCard /><div><h2>Verify CHO ID</h2><p>Scan or upload your City Health Office ID so an administrator can review it.</p></div></div>
            <StaffIdCapture photo={photo} details={details} detectedPosition={detectedPosition} selectedRole={selectedRole.label} disabled={savingPhotos}
              onPhoto={(file) => {
                if (file !== photo) {
                  setDetails((current) => ({ ...current, first_name: '', middle_initial: '', last_name: '', staff_id_number: '', office: '' }))
                }
                acceptIdPhoto(file)
                setDetectedPosition('')
              }}
              onRead={(extracted, position) => {
                setDetails((current) => ({ ...current, ...Object.fromEntries(Object.entries(extracted).filter(([, value]) => value)) }))
                setDetectedPosition(position)
              }}
              onRetake={() => {
                acceptIdPhoto(null)
                setDetectedPosition('')
                setDetails((current) => ({
                  ...current, first_name: '', middle_initial: '', last_name: '', staff_id_number: '', office: '',
                }))
              }} onBusyChange={setReading} />
          </section>
        )}

        {step === 3 && (
          <form id="registration-form" className="registration-panel" onSubmit={submit}>
            <div className="registration-section-title"><UserRound /><div><h2>Personal Information</h2><p>Review the information from your CHO ID and complete your account details.</p></div></div>
            <div className="registration-information">
              <section className="registration-group">
                <h3><IdCard size={22} /> Basic Information</h3>
                <div>
                  <div className="registration-names">
                    <Field name="first_name" label="First Name" maxLength={150} autoComplete="given-name" {...field} />
                    <Field name="middle_initial" label="Middle Initial" maxLength={1} required={false} autoComplete="additional-name" {...field} />
                    <Field name="last_name" label="Last Name" maxLength={150} autoComplete="family-name" {...field} />
                  </div>
                  <Field name="staff_id_number" label="Staff ID Number" maxLength={80} {...field} />
                  <label className="registration-field">
                    <span>Position / Role</span><input readOnly value={selectedRole.label} />
                  </label>
                  <Field name="office" label="Office / Unit" maxLength={150} placeholder="City Health Office – Lucena" {...field} />
                  {role === 'bhc' ? (
                    <div className="registration-field">
                      <span>Assigned Facility <span aria-hidden="true">*</span></span>
                      <SearchableReferralSelect name="barangay_designation" label="Assigned Facility" required
                        placeholder={barangayError ? 'Barangay health centers unavailable' : 'Search barangay health centers…'}
                        defaultValue={details.barangay_designation}
                        items={barangays.map((barangay) => ({ value: barangay, label: barangay + ' BHC' }))}
                        onValueChange={(value) => update('barangay_designation', value)} />
                    </div>
                  ) : (
                    <label className="registration-field">
                      <span>Assigned Facility</span><input readOnly value="Lucena City Health Office" />
                    </label>
                  )}
                  {barangayError && <p className="registration-error" role="alert">{barangayError}</p>}
                  {role === 'doctor' && (
                    <div className="registration-field">
                      <span>Specialty <span aria-hidden="true">*</span></span>
                      <SearchableReferralSelect name="specialty" label="Specialty" placeholder="Search specialties…" required
                        defaultValue={details.specialty} items={specialtyOptions} onValueChange={(value) => update('specialty', value)} />
                    </div>
                  )}
                  {role === 'doctor' && details.specialty === 'Other' && (
                    <Field name="other_specialty" label="Specify Specialty" maxLength={100} {...field} />
                  )}
                </div>
              </section>

              <div className="registration-information-side">
                <section className="registration-group">
                  <h3><Phone size={20} /> Contact Information</h3>
                  <div>
                    <Field name="contact_number" label="Mobile Number" type="tel" autoComplete="tel" maxLength={30} placeholder="+63 917 123 4567" {...field} />
                    <Field name="email" label="Email Address" type="email" autoComplete="email" maxLength={254} {...field} />
                  </div>
                </section>
                <section className="registration-group">
                  <h3><LockKeyhole size={21} /> Account Information</h3>
                  <div>
                    <Field name="username" label="Username" autoComplete="username" maxLength={150} {...field} />
                    <div className="registration-field">
                      <label htmlFor="registration-password">Password <span aria-hidden="true">*</span></label>
                      <PasswordInput id="registration-password" autoComplete="new-password" required minLength={8} maxLength={128}
                        value={password} onChange={(event) => setPassword(event.target.value)} />
                    </div>
                    <div className="registration-field">
                      <label htmlFor="registration-confirm">Confirm Password <span aria-hidden="true">*</span></label>
                      <PasswordInput id="registration-confirm" autoComplete="new-password" required minLength={8} maxLength={128}
                        value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
                    </div>
                  </div>
                </section>
              </div>
            </div>
          </form>
        )}

        {error && <p className="registration-error" role="alert">{error}</p>}
        {notice && <p className="registration-notice" role="status">{notice}</p>}
        {savingPhotos && <p className="registration-notice" role="status">Saving your photo…</p>}
        {photoSaveError && <p className="registration-notice" role="status">{photoSaveError}</p>}
        <footer className="registration-footer">
          <button type="button" className="login-text-button" disabled={reading || faceBusy || savingPhotos || submitting}
            onClick={() => step === 0 ? onBack() : goToStep(step - 1)}>
            <ArrowLeft size={18} /> {step === 0 ? 'Back to Sign In' : `Back to ${steps[step - 1]}`}
          </button>
          <div>
            {step === 3 ? <>
              <button type="button" className="registration-secondary" disabled={submitting || savingPhotos} onClick={saveDraft}><Save size={18} /> Save as Draft</button>
              <button type="submit" form="registration-form" className="registration-primary" disabled={submitting || savingPhotos}><UserPlus size={19} /> {submitting ? 'Submitting…' : 'Create Account'}</button>
            </> : <button type="button" className="registration-primary" disabled={savingPhotos || (step === 0 ? !selectedRole : step === 1 ? !facePhoto || faceBusy : !photo || reading)}
              onClick={() => goToStep(step + 1)}>Next <ArrowRight size={19} /></button>}
          </div>
        </footer>
      </section>
    </main>
  )
}
