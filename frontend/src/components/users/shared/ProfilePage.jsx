import { useSuccessToast } from './appToast'
import StatusBadge from './StatusBadge'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Building2, Camera, Check, Edit, Eye, EyeOff, Loader2, Mail, MapPin, ShieldCheck, UserRound, X } from 'lucide-react'
import { getStoredUser, getUserDisplayName } from '../../../services/authUser'
import { saveProfilePhoto } from '../../../services/profilePhoto'
import { fetchCurrentPatientProfile, fetchCurrentStaffProfile, updateCurrentPatientProfile, updateCurrentStaffProfile } from '../../../services/users'
import { getApiErrorMessage } from '../../../services/apiErrors'
import ProfileAvatar from './ProfileAvatar'
import './ProfilePage.css'

const roleNames = { bhc: 'BHC Staff', cho: 'CHO Staff', opd: 'OPD Staff', pharmacist: 'Pharmacist', doctor: 'Doctor', patient: 'Patient' }
const birthDateFormatter = new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeZone: 'UTC' })

function formatBirthDate(value) {
  const date = Date.parse(value)
  return Number.isFinite(date) ? birthDateFormatter.format(date) : ''
}

function ProfileField({ label, value, preserveCase = false }) {
  return <div><dt>{label}</dt><dd data-preserve-case={preserveCase || undefined}>{value || 'Not set'}</dd></div>
}

function PatientPhilHealth({ status, number }) {
  const [isVisible, setIsVisible] = useState(false)
  const numberId = useId()
  const maskedNumber = number.length > 4 ? `•••• ${number.slice(-4)}` : '••••'
  const VisibilityIcon = isVisible ? EyeOff : Eye

  return (
    <section className="account-profile-panel account-profile-philhealth" aria-label="PhilHealth">
      <header><ShieldCheck size={18} aria-hidden="true" /><h2>PhilHealth</h2></header>
      <dl className="account-profile-details">
        <ProfileField label="Membership Status" value={status} />
        {number ? (
          <div>
            <dt>PhilHealth Number</dt>
            <dd className="account-profile-philhealth-number">
              <span id={numberId}>{isVisible ? number : maskedNumber}</span>
              <button type="button" aria-controls={numberId} onClick={() => setIsVisible((visible) => !visible)}>
                <VisibilityIcon size={15} aria-hidden="true" />{isVisible ? 'Hide Number' : 'Show Number'}
              </button>
            </dd>
          </div>
        ) : <ProfileField label="PhilHealth Number" value="Not recorded" />}
      </dl>
    </section>
  )
}

function ProfileEditDialog({ profile, isPatient, roleName, isSaving, error, onClose, onSave }) {
  const dialog = useRef(null)
  const titleId = useId()
  const formId = useId()
  const personalId = useId()
  const accountId = useId()
  const user = profile.user || {}
  const firstName = isPatient ? user.first_name || '' : profile.given_name ?? user.first_name ?? ''
  const middleInitial = profile.middle_initial || ''

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [])

  return <dialog ref={dialog} className="mc-modal mc-modal-workflow account-profile-dialog" aria-labelledby={titleId}
    aria-busy={isSaving} onCancel={(event) => { event.preventDefault(); if (!isSaving) onClose() }}>
    <header className="mc-modal-header"><div><span>Account</span><h2 id={titleId}>Edit Profile</h2><p>{getUserDisplayName(user)}</p></div>
      <button className="mc-modal-close" type="button" aria-label="Close edit profile" disabled={isSaving} onClick={onClose}><X size={18} aria-hidden="true" /></button>
    </header>
    <form id={formId} className="mc-modal-scroll account-profile-edit-body" onSubmit={onSave}>
      <fieldset className="account-profile-edit-grid" disabled={isSaving}>
        <legend className="account-profile-sr-only">Profile information</legend>
        <section className="account-profile-edit-section" aria-labelledby={personalId}>
          <h3 id={personalId}><UserRound size={17} aria-hidden="true" />Personal Information</h3>
          <div className="account-profile-field-grid">
            <label><span>First Name *</span><input name="firstName" type="text" defaultValue={firstName} maxLength={150} required autoComplete="given-name" /></label>
            {!isPatient && <label><span>Middle Initial</span><input name="middleInitial" type="text" defaultValue={middleInitial} maxLength={1} pattern="\p{L}" autoComplete="additional-name" /><small>One letter; leave blank if none.</small></label>}
            <label><span>Last Name *</span><input name="lastName" type="text" defaultValue={user.last_name || ''} maxLength={150} required autoComplete="family-name" /></label>
            <label><span>Email</span><input name="email" type="email" defaultValue={user.email || ''} maxLength={254} autoComplete="email" /></label>
            <label><span>Contact Number</span><input name="contactNumber" type="tel" defaultValue={profile.contact_number || ''} maxLength={isPatient ? 11 : 30}
              pattern={isPatient ? '[0-9]{0,11}' : undefined} inputMode={isPatient ? 'numeric' : 'tel'} autoComplete="tel" />{isPatient && <small>Up to 11 digits.</small>}</label>
          </div>
        </section>
        <section className="account-profile-edit-section" aria-labelledby={accountId}>
          <h3 id={accountId}><ShieldCheck size={17} aria-hidden="true" />Account Information</h3>
          <div className="account-profile-field-grid">
            <label><span>Username</span><input name="username" type="text" value={user.username || ''} readOnly /><small>Username cannot be edited.</small></label>
            <label><span>Role</span><input type="text" value={roleName} readOnly /></label>
            {!isPatient ? <>
              <label><span>Staff ID Number</span><input name="staffIdNumber" type="text" value={profile.staff_id_number || ''} readOnly data-preserve-case /></label>
              <label><span>Office / Unit</span><input name="office" type="text" value={profile.office || ''} readOnly /></label>
              <label><span>Position</span><input name="position" type="text" defaultValue={profile.position || ''} readOnly /></label>
              {user.role === 'doctor' && <label><span>Specialty</span><input name="specialty" type="text" defaultValue={profile.specialty || ''} /></label>}
              {user.role === 'bhc' && <label className="account-profile-field-wide"><span>Barangay Designation</span><input name="barangayDesignation" type="text" defaultValue={profile.barangay_designation || ''} readOnly /></label>}
            </> : <>
              <label><span>Barangay</span><input type="text" value={profile.barangay || ''} readOnly /></label>
              <label><span>Municipality</span><input type="text" value={profile.municipality || ''} readOnly /></label>
            </>}
          </div>
        </section>
      </fieldset>
    </form>
    <footer className="mc-modal-actions">
      {error && <p role="alert">{error}</p>}
      <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isSaving} onClick={onClose}>Cancel</button>
      <button className="mc-modal-button mc-modal-primary" type="submit" form={formId} disabled={isSaving || !profile.id}>
        {isSaving ? <Loader2 size={16} className="cho-map-spin" aria-hidden="true" /> : <Check size={16} aria-hidden="true" />}{isSaving ? 'Saving...' : 'Save Changes'}
      </button>
    </footer>
  </dialog>
}

function ProfilePage({ roleLabel = 'MediCENA User', onProfileUpdated }) {
  const showSuccessToast = useSuccessToast()
  const storedUser = useMemo(() => getStoredUser(), [])
  const isPatient = storedUser?.role === 'patient'
  const [profile, setProfile] = useState(null)
  const [isEditing, setIsEditing] = useState(false)
  const [isLoading, setIsLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [editError, setEditError] = useState('')
  const [photoError, setPhotoError] = useState('')

  useEffect(() => {
    let isMounted = true
    const loadProfile = async () => {
      try {
        const backendProfile = isPatient ? await fetchCurrentPatientProfile() : await fetchCurrentStaffProfile()
        if (isMounted) {
          setProfile(backendProfile)
          setErrorMessage('')
        }
      } catch (error) {
        if (isMounted) {
          setProfile({ user: storedUser })
          setErrorMessage(isPatient && error.response?.status === 404
            ? 'No patient record is linked to this account. Please contact your health center.'
            : 'Unable to load full profile from the backend. Showing saved login details.')
        }
      } finally {
        if (isMounted) setIsLoading(false)
      }
    }
    loadProfile()
    return () => { isMounted = false }
  }, [isPatient, storedUser])

  const user = profile?.user || storedUser || {}
  const displayName = getUserDisplayName(user)
  const roleName = roleNames[user.role] || roleLabel
  const firstName = isPatient ? user.first_name || '' : profile?.given_name ?? user.first_name ?? ''
  const middleInitial = profile?.middle_initial || ''
  const facility = profile?.facility_detail?.name || user.facility_detail?.name || ''
  const designation = isPatient ? profile?.barangay || '' : user.role === 'bhc' ? profile?.barangay_designation || '' : ''
  const location = [facility, designation].filter((value, index, values) => value && values.indexOf(value) === index).join(' · ')
  const status = user.is_active === false ? 'Inactive' : user.is_active === true ? 'Active' : ''

  const handleProfileImageChange = (event) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!file.type.startsWith('image/')) {
      setPhotoError('Choose an image file for your profile picture.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      try {
        saveProfilePhoto(storedUser, String(reader.result || ''))
        setPhotoError('')
      } catch {
        setPhotoError('Unable to save this photo in your browser. Try a smaller image.')
      }
    }
    reader.onerror = () => setPhotoError('Unable to read this image. Choose another file.')
    reader.readAsDataURL(file)
  }

  const handleSaveProfile = async (event) => {
    event.preventDefault()
    if (!profile?.id) {
      setEditError('This account has no editable profile yet. Please contact your health center.')
      return
    }
    if (isSaving) return
    setEditError('')
    const formData = new FormData(event.currentTarget)
    try {
      setIsSaving(true)
      const updatedProfile = isPatient ? await updateCurrentPatientProfile(formData) : await updateCurrentStaffProfile(profile.id, formData)
      setProfile(updatedProfile)
      onProfileUpdated?.(updatedProfile.user)
      setIsEditing(false)
      setErrorMessage('')
      showSuccessToast('Profile updated.')
    } catch (error) {
      setEditError(getApiErrorMessage(error, 'Unable to update profile information. Please try again.'))
    } finally {
      setIsSaving(false)
    }
  }

  return <div className="account-profile-page">
    <header className="cho-page-heading account-profile-heading">
      <div><span>Account</span><h1>Profile</h1><p>Review your personal details and account information.</p></div>
      <button className="account-profile-edit-button" type="button" disabled={isLoading || isSaving || !profile?.id}
        aria-haspopup="dialog" onClick={() => { setIsEditing(true); setEditError('') }}><Edit size={15} aria-hidden="true" />Edit Profile</button>
    </header>
    {errorMessage && <p className="account-profile-message" role="alert"><AlertTriangle size={17} aria-hidden="true" />{errorMessage}</p>}
    {photoError && <p className="account-profile-message" role="alert"><AlertTriangle size={17} aria-hidden="true" />{photoError}</p>}
    {!isLoading && user.email_verification_deferred && ['cho', 'pharmacist', 'opd', 'bhc'].includes(user.role) && !user.email?.trim() && <p className="account-profile-message" role="status"><Mail size={17} aria-hidden="true" /><span>Email is not set. Add your email through Edit Profile to receive login verification codes and password-reset links. Email verification starts on your next sign-in after saving it.</span></p>}

    <section className="account-profile-summary" aria-label="Profile summary">
      <div className="account-profile-photo">
        <ProfileAvatar user={user} className="account-profile-avatar" iconSize={32} />
        <label className="account-profile-photo-action" title="Change profile picture"><Camera size={14} aria-hidden="true" />
          <input type="file" accept="image/*" aria-label="Change profile picture" onChange={handleProfileImageChange} />
        </label>
      </div>
      <div className="account-profile-identity">
        <div className="account-profile-name-row"><h2>{displayName}</h2><span className="account-profile-role">{roleName}</span></div>
        {(profile?.position || roleLabel) !== roleName && <p>{profile?.position || roleLabel}</p>}
        {location && <p className="account-profile-location"><MapPin size={14} aria-hidden="true" /><span>{location}</span></p>}
      </div>
      <div className="account-profile-status"><span>Account Status</span>{status ? <StatusBadge status={status} /> : <span>{isLoading ? 'Loading...' : 'Not set'}</span>}</div>
    </section>

    <div className={`account-profile-sections${isPatient ? ' account-profile-patient-sections' : ''}`} aria-busy={isLoading}>
      {isLoading ? <p className="account-profile-loading" role="status"><Loader2 size={19} className="cho-map-spin" aria-hidden="true" />Loading profile details...</p> : <>
        <section className="account-profile-panel account-profile-personal" aria-label="Personal information">
          <header><UserRound size={18} aria-hidden="true" /><h2>Personal Information</h2></header>
          <dl className="account-profile-details">
            <ProfileField label="First Name" value={firstName} />
            {!isPatient && <ProfileField label="Middle Initial" value={middleInitial} />}
            <ProfileField label="Last Name" value={user.last_name} />
            {isPatient && <>
              <ProfileField label="Birth Date" value={formatBirthDate(profile?.date_of_birth)} />
              <ProfileField label="Sex" value={profile?.sex} />
              <ProfileField label="Civil Status" value={profile?.civil_status} />
            </>}
            <ProfileField label="Email" value={user.email} preserveCase />
            <ProfileField label="Contact Number" value={profile?.contact_number} />
          </dl>
        </section>
        {isPatient && <section className="account-profile-panel account-profile-address" aria-label="Address">
          <header><MapPin size={18} aria-hidden="true" /><h2>Address</h2></header>
          <dl className="account-profile-details">
            <ProfileField label="Barangay" value={profile?.barangay} />
            <ProfileField label="Municipality" value={profile?.municipality} />
          </dl>
        </section>}
        <section className="account-profile-panel account-profile-account" aria-label="Account information">
          <header><Building2 size={18} aria-hidden="true" /><h2>Account Information</h2></header>
          <dl className="account-profile-details">
            <ProfileField label="Username" value={user.username} preserveCase />
            <ProfileField label="Role" value={roleName} />
            {!isPatient && <>
              <ProfileField label="Staff ID Number" value={profile?.staff_id_number} preserveCase />
              <ProfileField label="Office / Unit" value={profile?.office} />
              <ProfileField label="Position" value={profile?.position || roleLabel} />
              <ProfileField label="Facility" value={facility} />
              {user.role === 'bhc' && <ProfileField label="Barangay Designation" value={profile?.barangay_designation} />}
              {user.role === 'doctor' && <ProfileField label="Specialty" value={profile?.specialty} />}
            </>}
          </dl>
        </section>
        {isPatient && <>
          <PatientPhilHealth status={profile?.philhealth_status} number={profile?.philhealth_id?.trim() || ''} />
          {profile?.id && <p className="account-profile-correction-note">Contact your BHC to correct your birth date, sex, civil status, address, or PhilHealth details.</p>}
        </>}
      </>}
    </div>
    {isEditing && profile?.id && <ProfileEditDialog profile={profile} isPatient={isPatient} roleName={roleName} isSaving={isSaving}
      error={editError} onClose={() => setIsEditing(false)} onSave={handleSaveProfile} />}
  </div>
}

export default ProfilePage
