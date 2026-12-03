import { useState } from 'react'
import { Check, LockKeyhole, ShieldCheck } from 'lucide-react'
import StatusBadge from '../../components/users/shared/StatusBadge'

// Preserve the existing two-panel settings layout with preview-only actions.
export default function PatientSettingsPreview() {
  const [status, setStatus] = useState('Active')
  const [notice, setNotice] = useState('')
  return <>
    <div className="patient-page-heading"><div><span>Settings</span><h1>Account Settings</h1><p>Change your password and update your account active status.</p></div></div>
    {notice && <div className="patient-settings-message" role="status"><Check size={16} />{notice}</div>}
    <section className="patient-settings-grid">
      <article className="patient-settings-panel">
        <div className="patient-settings-heading"><div className="patient-settings-icon"><LockKeyhole size={22} /></div><div><h2>Change Password</h2><p>Enables you to change your current password.</p></div></div>
        <form className="patient-settings-form" onInput={event => event.currentTarget.elements.confirmPassword.setCustomValidity('')} onSubmit={event => {
          event.preventDefault()
          const values = new FormData(event.currentTarget)
          if (values.get('newPassword') !== values.get('confirmPassword')) {
            const confirmation = event.currentTarget.elements.confirmPassword
            confirmation.setCustomValidity('The new passwords must match.')
            confirmation.reportValidity()
            return
          }
          event.currentTarget.reset()
          setNotice('Preview complete. Your real password has not changed.')
        }}>
          <label><span>Current Password</span><input name="currentPassword" type="password" placeholder="Enter current password" autoComplete="current-password" required /></label>
          <label><span>New Password</span><input name="newPassword" type="password" placeholder="Enter new password" autoComplete="new-password" minLength={8} required /></label>
          <label><span>Confirm Password</span><input name="confirmPassword" type="password" placeholder="Confirm new password" autoComplete="new-password" minLength={8} required /></label>
          <button type="submit"><Check size={15} />Save Password</button>
        </form>
      </article>
      <article className="patient-settings-panel">
        <div className="patient-settings-heading"><div className="patient-settings-icon"><ShieldCheck size={22} /></div><div><h2>Change Active Status</h2><p>Enables you to change your status from Inactive to Active or vice versa.</p></div></div>
        <div className="patient-status-card"><span>Current Status</span><StatusBadge status={status} /></div>
        <div className="patient-status-toggle" aria-label="Change active status"><button className={status === 'Active' ? 'active' : ''} disabled={status === 'Active'} type="button" onClick={() => { setStatus('Active'); setNotice('Active status updated in this preview only.') }}><Check size={15} />Active</button><button className={status === 'Inactive' ? 'active danger' : 'danger'} disabled={status === 'Inactive'} type="button" onClick={() => { setStatus('Inactive'); setNotice('Active status updated in this preview only.') }}>Inactive</button></div>
      </article>
    </section>
  </>
}
