import { useEffect, useState } from 'react'
import { ArrowLeft, KeyRound, Mail, Smartphone } from 'lucide-react'
import api from '../api'
import { getApiErrorMessage } from '../services/apiErrors'
import PasswordInput from './PasswordInput'
import './AuthTheme.css'
import './StaffRegistration.css'
import './Login.css'

export default function PasswordReset({ initialUsername, resetLink, onBack }) {
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [error, setError] = useState('')
  const [channel, setChannel] = useState('email')
  const [smsChallenge, setSmsChallenge] = useState(null)
  const [requestValues, setRequestValues] = useState(null)
  const [resendSeconds, setResendSeconds] = useState(0)
  const confirming = Boolean(resetLink || smsChallenge)
  useEffect(() => {
    if (resendSeconds <= 0) return
    const timer = window.setTimeout(() => setResendSeconds((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendSeconds])

  async function requestCode(values) {
    const { data } = await api.post('auth/password-reset/', { ...values, channel })
    if (channel === 'sms') {
      setSmsChallenge(data)
      setRequestValues(values)
      setResendSeconds(data.resend_after)
    } else setMessage(data.detail)
  }

  async function submit(event) {
    event.preventDefault()
    const values = Object.fromEntries(new FormData(event.currentTarget))
    setError('')
    if (confirming && values.password !== values.confirm_password) {
      setError('Passwords do not match.')
      return
    }
    setPending(true)
    try {
      if (!confirming) await requestCode(values)
      else {
        const { data } = await api.post(
          smsChallenge ? 'auth/password-reset/confirm-sms/' : 'auth/password-reset/confirm/',
          smsChallenge ? { ...values, challenge: smsChallenge.challenge } : { ...values, ...resetLink },
        )
        setMessage(data.detail)
      }
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to complete password reset. Please try again.'))
    } finally { setPending(false) }
  }

  async function resend() {
    setPending(true)
    setError('')
    try { await requestCode(requestValues) }
    catch (requestError) { setError(getApiErrorMessage(requestError, 'Unable to resend the reset code.')) }
    finally { setPending(false) }
  }

  return <main className="login-page">
    <section className="auth-card registration-shell password-reset-card" aria-labelledby="reset-title">
      <header><h1 id="reset-title">{confirming ? 'Set a New Password' : 'Forgot Password?'}</h1>
        <p>{smsChallenge ? smsChallenge.detail : confirming ? 'Enter a new password for your MediCENA account.' : 'Choose email or SMS. Enter your User ID and the contact details saved on your account.'}</p>
      </header>
      {message ? <p className="registration-notice" role="status">{message}</p> : <form className="login-form" onSubmit={submit}>
        {confirming ? <>
          {smsChallenge && <label className="registration-field">SMS verification code<input required name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" minLength={6} maxLength={6} placeholder="6-digit code" /><small>Expires in 10 minutes. Use the latest code sent to your registered mobile number.</small></label>}
          <div className="registration-field"><label htmlFor="reset-new">New Password</label><PasswordInput id="reset-new" name="password" autoComplete="new-password" required minLength={8} maxLength={128} /></div>
          <div className="registration-field"><label htmlFor="reset-confirm">Confirm Password</label><PasswordInput id="reset-confirm" name="confirm_password" autoComplete="new-password" required minLength={8} maxLength={128} /></div>
        </> : <>
          <fieldset className="auth-channel-options"><legend>Receive password reset instructions by</legend><label><input type="radio" name="channel" value="email" checked={channel === 'email'} onChange={() => setChannel('email')} /><Mail size={16} />Email</label><label><input type="radio" name="channel" value="sms" checked={channel === 'sms'} onChange={() => setChannel('sms')} /><Smartphone size={16} />SMS</label></fieldset>
          <label className="registration-field">User ID<input required name="username" autoComplete="username" maxLength={150} defaultValue={requestValues?.username || initialUsername} /></label>
          {channel === 'email' ? <label className="registration-field">Registered Email Address<input key="email" required name="email" type="email" autoComplete="email" maxLength={254} /></label> : <label className="registration-field">Registered Mobile Number<input key="phone" required name="phone" type="tel" autoComplete="tel" maxLength={20} placeholder="09XXXXXXXXX or +639XXXXXXXXX" /></label>}
        </>}
        {error && <p className="registration-error" role="alert">{error}</p>}
        <button type="submit" className="registration-primary" disabled={pending}>{confirming ? <KeyRound size={18} /> : channel === 'sms' ? <Smartphone size={18} /> : <Mail size={18} />}{pending ? 'Please wait…' : confirming ? 'Reset Password' : channel === 'sms' ? 'Send SMS Reset Code' : 'Email Reset Link'}</button>
        {smsChallenge && <div className="auth-code-actions"><button type="button" className="login-text-button" disabled={pending || resendSeconds > 0} onClick={resend}>{resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend SMS code'}</button><button type="button" className="login-text-button" disabled={pending} onClick={() => { setSmsChallenge(null); setError('') }}>Change reset method</button></div>}
      </form>}
      <button className="login-text-button" type="button" disabled={pending} onClick={onBack}><ArrowLeft size={18} /> Back to Sign In</button>
    </section>
  </main>
}
