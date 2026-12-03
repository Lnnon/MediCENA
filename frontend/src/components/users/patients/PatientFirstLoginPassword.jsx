import { useState } from 'react'
import { AlertTriangle, Check, Eye, EyeOff, KeyRound, LogOut, ShieldCheck } from 'lucide-react'
import { changePassword } from '../../../services/users'
import '../../AuthTheme.css'
import './PatientFirstLoginPassword.css'

export default function PatientFirstLoginPassword({ onComplete, onLogout }) {
  const [form, setForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' })
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [complete, setComplete] = useState(false)
  const [visiblePasswords, setVisiblePasswords] = useState({})

  const update = (field, value) => setForm((current) => ({ ...current, [field]: value }))
  const togglePassword = (field) => setVisiblePasswords((current) => ({ ...current, [field]: !current[field] }))

  const submit = async (event) => {
    event.preventDefault()
    setError('')
    if (form.newPassword !== form.confirmPassword) {
      setError('New password and confirmation do not match.')
      return
    }
    if (form.newPassword === form.currentPassword) {
      setError('Choose a new password that is different from your temporary password.')
      return
    }
    setSaving(true)
    try {
      const result = await changePassword(form)
      if (result.user) localStorage.setItem('user', JSON.stringify(result.user))
      setComplete(true)
      setForm({ currentPassword: '', newPassword: '', confirmPassword: '' })
    } catch (requestError) {
      const errors = requestError.response?.data
      setError(errors?.detail || errors?.new_password?.[0] || 'Unable to change the password. Check the temporary password and try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <main className="auth-page patient-first-login-page">
      <section className="patient-first-login-card" aria-labelledby="first-login-password-title">
        <div className="patient-first-login-heading-icon"><ShieldCheck size={27} /></div>
        {complete ? (
          <div className="patient-first-login-success" role="status">
            <span><Check size={24} /></span>
            <p className="patient-first-login-eyebrow">Password Updated</p>
            <h1 id="first-login-password-title">Your account is ready</h1>
            <p>Your new password has been saved. Continue to your patient portal.</p>
            <button type="button" onClick={onComplete}>Continue to MediCena</button>
          </div>
        ) : (
          <>
            <p className="patient-first-login-eyebrow">First time signing in</p>
            <h1 id="first-login-password-title">Change your password</h1>
            <p className="patient-first-login-intro">For your account security, replace the temporary password before continuing to the patient portal.</p>
            {error && <div className="patient-first-login-error" role="alert"><AlertTriangle size={17} />{error}</div>}
            <form className="patient-first-login-form" onSubmit={submit}>
              <label htmlFor="first-login-current-password"><span>Temporary Password</span><div className="patient-first-login-password-input"><input id="first-login-current-password" data-preserve-case type={visiblePasswords.currentPassword ? 'text' : 'password'} autoComplete="current-password" value={form.currentPassword} onChange={(event) => update('currentPassword', event.target.value)} required /><button type="button" onClick={() => togglePassword('currentPassword')} aria-label={`${visiblePasswords.currentPassword ? 'Hide' : 'Show'} temporary password`} aria-controls="first-login-current-password" aria-pressed={Boolean(visiblePasswords.currentPassword)}>{visiblePasswords.currentPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></div></label>
              <label htmlFor="first-login-new-password"><span>New Password</span><div className="patient-first-login-password-input"><input id="first-login-new-password" data-preserve-case type={visiblePasswords.newPassword ? 'text' : 'password'} autoComplete="new-password" value={form.newPassword} onChange={(event) => update('newPassword', event.target.value)} minLength={8} required /><button type="button" onClick={() => togglePassword('newPassword')} aria-label={`${visiblePasswords.newPassword ? 'Hide' : 'Show'} new password`} aria-controls="first-login-new-password" aria-pressed={Boolean(visiblePasswords.newPassword)}>{visiblePasswords.newPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></div></label>
              <label htmlFor="first-login-confirm-password"><span>Confirm New Password</span><div className="patient-first-login-password-input"><input id="first-login-confirm-password" data-preserve-case type={visiblePasswords.confirmPassword ? 'text' : 'password'} autoComplete="new-password" value={form.confirmPassword} onChange={(event) => update('confirmPassword', event.target.value)} minLength={8} required /><button type="button" onClick={() => togglePassword('confirmPassword')} aria-label={`${visiblePasswords.confirmPassword ? 'Hide' : 'Show'} confirmed password`} aria-controls="first-login-confirm-password" aria-pressed={Boolean(visiblePasswords.confirmPassword)}>{visiblePasswords.confirmPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}</button></div></label>
              <p className="patient-first-login-password-hint"><KeyRound size={15} />Use at least 8 characters and choose a password you have not used before.</p>
              <button type="submit" disabled={saving}>{saving ? 'Saving password…' : 'Save New Password'}</button>
            </form>
            <button className="patient-first-login-logout" type="button" onClick={onLogout}><LogOut size={15} />Sign out</button>
          </>
        )}
      </section>
    </main>
  )
}
