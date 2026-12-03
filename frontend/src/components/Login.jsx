import { useEffect, useState } from 'react'
import { CircleHelp, Home, LogIn, Mail, Smartphone, UserRound, Users } from 'lucide-react'
import AuthBrand from './AuthBrand'
import api from '../api'
import { storeSession } from '../services/authUser'
import { getApiErrorMessage } from '../services/apiErrors'
import PasswordInput from './PasswordInput'
import VerificationCard from './VerificationCard'
import './Login.css'

const supportEmail = 'mailto:mediflow.dll@gmail.com'

function Login({ onBackHome, onLogin, onRegister, onForgotPassword }) {
  const [credentials, setCredentials] = useState({ userId: '', password: '' })
  const [error, setError] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [channel, setChannel] = useState('email')
  const [verification, setVerification] = useState(null)
  const [code, setCode] = useState('')
  const [resendSeconds, setResendSeconds] = useState(0)
  const [requiresVerification, setRequiresVerification] = useState(false)

  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' }) }, [])
  useEffect(() => {
    let active = true
    api.get('auth/login-options/').then(({ data }) => {
      if (active) setRequiresVerification(data.login_verification_required)
    }).catch(() => {})
    return () => { active = false }
  }, [])
  useEffect(() => {
    if (resendSeconds <= 0) return
    const timer = window.setTimeout(() => setResendSeconds((value) => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendSeconds])

  const updateCredential = (field, value) => {
    setCredentials((current) => ({ ...current, [field]: value }))
    setError('')
  }

  const completeLogin = (data) => {
    storeSession(data)
    onLogin(data.user.role, data.user)
  }

  const handleSubmit = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)

    try {
      const response = await api.post('auth/login/', {
        username: credentials.userId.trim().toLowerCase(),
        password: credentials.password,
        ...(requiresVerification ? { channel } : {}),
      })

      if (response.data.verification_required) {
        setVerification(response.data)
        setResendSeconds(response.data.resend_after)
        setCredentials((current) => ({ ...current, password: '' }))
      } else completeLogin(response.data)
    } catch (requestError) {
      setError(getApiErrorMessage(requestError, 'Unable to sign in. Check your credentials and try again.', 'Unable to reach the sign-in service. Check that the backend is running and try again.'))
    } finally {
      setIsSubmitting(false)
    }
  }

  const verifyCode = async (event) => {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      const { data } = await api.post('auth/verify-code/', { challenge: verification.challenge, code })
      completeLogin(data)
    } catch (requestError) { setError(getApiErrorMessage(requestError, 'Unable to verify this code. Please try again.')) }
    finally { setIsSubmitting(false) }
  }

  const resendCode = async (selectedChannel = verification.channel) => {
    setError('')
    setIsSubmitting(true)
    try {
      const { data } = await api.post('auth/resend-code/', { challenge: verification.challenge, channel: selectedChannel })
      setVerification(data)
      setCode('')
      setResendSeconds(data.resend_after)
    } catch (requestError) { setError(getApiErrorMessage(requestError, 'Unable to send another code. Please try again.')) }
    finally { setIsSubmitting(false) }
  }

  if (verification) return <VerificationCard
    verification={verification}
    code={code}
    onCodeChange={setCode}
    onSubmit={verifyCode}
    onResend={resendCode}
    onBack={() => { setVerification(null); setCode(''); setError('') }}
    onBackHome={onBackHome}
    onRegister={onRegister}
    error={error}
    isSubmitting={isSubmitting}
    resendSeconds={resendSeconds}
  />

  return (
    <main className="auth-page login-page">
      <section className="auth-card login-card login-classic-card" aria-labelledby="login-title">
        <header className="login-classic-heading">
          <AuthBrand />
          <h1 id="login-title" className="login-visually-hidden">Sign In to MediCena</h1>
          <p className="login-intro">Enter your credentials to access your account.</p>
        </header>

        <div className="login-content">
          <form className="login-form" onSubmit={handleSubmit}>
            <div className="login-field">
              <label htmlFor="user-id">User ID</label>
              <div className="login-input">
                <UserRound size={21} aria-hidden="true" />
                <input
                  id="user-id"
                  autoComplete="username"
                  type="text"
                  required
                  placeholder="Enter your User ID"
                  value={credentials.userId}
                  onChange={(event) => updateCredential('userId', event.target.value)}
                />
              </div>
            </div>
            <div className="login-field">
              <div className="login-label-row">
                <label htmlFor="password">Password</label>
                <button className="login-text-button" type="button" onClick={() => onForgotPassword(credentials.userId)}>Forgot Password?</button>
              </div>
              <PasswordInput
                id="password"
                icon
                autoComplete="current-password"
                required
                placeholder="Enter your Password"
                value={credentials.password}
                onChange={(event) => updateCredential('password', event.target.value)}
              />
            </div>
            {requiresVerification && <fieldset className="auth-channel-options"><legend>Send verification code by</legend><label><input type="radio" name="verification-channel" value="email" checked={channel === 'email'} onChange={() => setChannel('email')} /><Mail size={16} />Email</label><label><input type="radio" name="verification-channel" value="sms" checked={channel === 'sms'} onChange={() => setChannel('sms')} /><Smartphone size={16} />SMS</label></fieldset>}
            {error && <p className="login-error" role="alert">{error}</p>}
            <button className="login-submit" type="submit" disabled={isSubmitting}>
              <LogIn size={20} aria-hidden="true" />
              {isSubmitting ? 'Please Wait' : 'Sign In'}
            </button>
          </form>

          <div className="login-staff-access">
            <Users size={20} aria-hidden="true" />
            <span>Are you a staff member?</span>
            <button className="login-text-button" type="button" onClick={onRegister}>Register</button>
          </div>

          <div className="login-divider">
            <span aria-hidden="true" />
            <button className="login-home" type="button" aria-label="Back to home" title="Back to home" onClick={onBackHome}>
              <Home size={17} aria-hidden="true" />
            </button>
            <span aria-hidden="true" />
          </div>

          <footer className="login-footer">
            <div className="login-links">
              <a href="#terms">Terms of Service</a>
              <a href="#privacy">Data Privacy Policy</a>
            </div>
            <div className="login-support">
              <CircleHelp size={17} aria-hidden="true" />
              <span>Need help?</span>
              <a href={supportEmail}>Contact Support</a>
            </div>
          </footer>
        </div>
      </section>
    </main>
  )
}

export default Login
