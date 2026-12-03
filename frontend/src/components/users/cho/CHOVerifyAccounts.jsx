import { useEffect, useRef, useState } from 'react'
import { IdCard, Search, ShieldCheck, X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { approveStaffRegistration, fetchStaffRegistrationFacePhoto, fetchStaffRegistrationPhoto, fetchStaffRegistrations } from '../../../services/users'
import CHOStaffCard from './CHOStaffCard'

const formatDate = (value) => new Date(value).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })

function RegistrationReview({ account, onClose, onVerified }) {
  const dialog = useRef(null)
  const [photo, setPhoto] = useState('')
  const [photoError, setPhotoError] = useState('')
  const [facePhoto, setFacePhoto] = useState('')
  const [faceError, setFaceError] = useState('')
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)
  const fields = [
    ...(account.first_name
      ? [['First Name', account.first_name], ['Middle Initial', account.middle_initial], ['Last Name', account.last_name]]
      : [['Name', account.full_name]]),
    ['Staff ID Number', account.staff_id_number],
    ['Position', account.position], ['Office / Unit', account.office],
    ['Assigned Facility', account.facility], ['Specialty', account.specialty],
    ['Email', account.email], ['Mobile Number', account.contact_number],
    ['Username', account.username], ['Submitted', formatDate(account.submitted_at)],
  ]

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let url
    fetchStaffRegistrationPhoto(account.id, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setPhoto(url)
    }).catch(() => {
      if (!controller.signal.aborted) setPhotoError('Unable to load the submitted ID. Reopen this application to try again.')
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [account.id])

  useEffect(() => {
    if (!account.has_face_photo) return undefined
    const controller = new AbortController()
    let url
    fetchStaffRegistrationFacePhoto(account.id, controller.signal).then((blob) => {
      if (controller.signal.aborted) return
      url = URL.createObjectURL(blob)
      setFacePhoto(url)
    }).catch(() => {
      if (!controller.signal.aborted) setFaceError('Unable to load the face photo. Reopen this application to try again.')
    })
    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [account.id, account.has_face_photo])

  async function approve() {
    setError('')
    setPending(true)
    try {
      await approveStaffRegistration(account.id)
      onVerified(account.username)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to verify this account. Please try again.'))
      setPending(false)
    }
  }

  return (
    <dialog ref={dialog} className="mc-modal cho-staff-review" aria-labelledby="staff-review-title" onCancel={(event) => {
      event.preventDefault()
      if (!pending) onClose()
    }}>
      <header className="mc-modal-header"><h2 id="staff-review-title">Review Staff Application</h2>
        <button type="button" className="mc-modal-close cho-staff-button" aria-label="Close review" disabled={pending} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="cho-staff-review-content">
        <div className="cho-staff-review-photos"><section>
          <h3>Submitted CHO ID</h3>
          {photoError ? <p role="alert">{photoError}</p> : photo ? (
            <img src={photo} alt={`CHO staff ID submitted by ${account.full_name}`} />
          ) : <p role="status">Loading ID photo…</p>}
        </section>
        <section>
          <h3>Submitted Face Photo</h3>
          {!account.has_face_photo ? <p>No face photo was included with this earlier application.</p>
            : faceError ? <p role="alert">{faceError}</p>
              : facePhoto ? <img className="cho-staff-face-photo" src={facePhoto} alt={`Face photo submitted by ${account.full_name}`} />
                : <p role="status">Loading face photo…</p>}
        </section></div>
        <dl>
          {fields.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </div>
      {error && <p className="patient-alert" role="alert">{error}</p>}
      <footer className="mc-modal-actions">
        <button type="button" className="mc-modal-button mc-modal-secondary cho-staff-button" disabled={pending} onClick={onClose}>Cancel</button>
        <button type="button" className="mc-modal-button mc-modal-primary cho-staff-button is-primary" disabled={!photo || (account.has_face_photo && !facePhoto) || pending} onClick={approve}>
          <ShieldCheck size={17} />{pending ? 'Verifying…' : 'Verify Account'}
        </button>
      </footer>
    </dialog>
  )
}

export default function CHOVerifyAccounts({ onVerified }) {
  const [accounts, setAccounts] = useState(null)
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState(null)
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    fetchStaffRegistrations().then((rows) => {
      if (active) setAccounts(rows)
    }).catch(() => {
      if (active) setError('Unable to load staff applications. Reopen Verify Accounts to try again.')
    })
    return () => { active = false }
  }, [])

  const visible = (accounts || []).filter((item) => [item.full_name, item.username, item.staff_id_number, item.position]
    .some((value) => value.toLowerCase().includes(search.trim().toLowerCase())))

  return (
    <>
      <div className="cho-manage-toolbar">
        <label><Search size={15} /><input type="search" aria-label="Search applications" placeholder="Search by name, staff ID, or role" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {accounts && <strong>{visible.length} pending</strong>}
      </div>
      {error ? <p className="patient-alert" role="alert">{error}</p> : !accounts ? <p role="status">Loading staff applications…</p> : (
        <div className="cho-staff-scroll" tabIndex={0} aria-label="Pending staff applications">
          {visible.map((item) => <CHOStaffCard key={item.id} title={item.full_name} subtitle={item.position} icon={IdCard}
            fields={[[ 'Staff ID', item.staff_id_number ], [ 'Assigned Facility', item.facility ], [ 'Submitted', formatDate(item.submitted_at) ]]}>
            <button type="button" className="cho-staff-button" onClick={() => setSelected(item)}>Review application</button>
          </CHOStaffCard>)}
          {!visible.length && <p className="cho-staff-empty">{accounts.length ? 'No applications match your search.' : 'No accounts are waiting for verification.'}</p>}
        </div>
      )}
      {selected && <RegistrationReview account={selected} onClose={() => setSelected(null)} onVerified={onVerified} />}
    </>
  )
}
