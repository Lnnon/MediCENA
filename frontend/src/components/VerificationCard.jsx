import { useEffect, useRef } from 'react'
import { ArrowLeft, CircleHelp, FileText, Home, Info, Mail, MessageSquareMore, RotateCw, ShieldCheck, Users } from 'lucide-react'
import AuthBrand from './AuthBrand'
import './VerificationCard.css'

function VerificationIllustration() {
  return <svg className="verification-illustration" viewBox="0 0 180 122" fill="none" aria-hidden="true">
    <circle cx="90" cy="77" r="62" fill="#edf5ff" />
    <circle cx="90" cy="77" r="54" fill="#dcecff" />
    <circle cx="90" cy="77" r="45" fill="#cbe2ff" />
    <path d="m44 62 42-30a7 7 0 0 1 8 0l42 30v48H44V62Z" fill="#1682f3" stroke="#0862cd" strokeWidth="2.5" strokeLinejoin="round" />
    <rect x="56" y="36" width="68" height="64" rx="6" fill="white" stroke="#0862cd" strokeWidth="2.5" />
    <path d="M69 70h42" stroke="#d4e5fb" strokeWidth="3" strokeLinecap="round" />
    <text x="90" y="63" textAnchor="middle" fill="#075fc9" fontFamily="Arial, sans-serif" fontSize="21" fontWeight="bold" letterSpacing="1">*****</text>
    <path d="m44 62 41 28a9 9 0 0 0 10 0l41-28v48H44V62Z" fill="#2c96ff" stroke="#0862cd" strokeWidth="2.5" strokeLinejoin="round" />
    <path d="m44 110 35-28m57 28-35-28" stroke="#0862cd" strokeWidth="2" strokeLinejoin="round" />
    <path d="M148 30V19m7 17 8-8m-4 17 10-2" stroke="#0869ef" strokeWidth="4" strokeLinecap="round" />
  </svg>
}

export default function VerificationCard({ verification, code, onCodeChange, onSubmit, onResend, onBack, onBackHome, onRegister, error, isSubmitting, resendSeconds }) {
  const inputs = useRef([])
  const digits = code.padEnd(6, ' ').slice(0, 6).split('').map((digit) => digit.trim())

  useEffect(() => { inputs.current[0]?.focus() }, [verification.challenge])

  const updateDigits = (index, text) => {
    const incoming = text.replace(/\D/g, '').slice(0, 6 - index)
    const next = [...digits]
    if (!incoming) next[index] = ''
    else [...incoming].forEach((digit, offset) => { next[index + offset] = digit })
    onCodeChange(next.map((digit) => digit || ' ').join('').trimEnd())
    if (incoming) inputs.current[Math.min(index + incoming.length, 5)]?.focus()
  }

  const handleKeyDown = (event, index) => {
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault()
      inputs.current[Math.max(0, Math.min(5, index + (event.key === 'ArrowLeft' ? -1 : 1)))]?.focus()
    } else if (event.key === 'Backspace' && !digits[index] && index > 0) {
      event.preventDefault()
      updateDigits(index - 1, '')
      inputs.current[index - 1]?.focus()
    }
  }

  return <main className="auth-page verification-page">
    <section className="auth-card verification-card" aria-labelledby="verification-title">
      <div className="verification-card-body">
        <header className="verification-heading">
          <AuthBrand />
          <VerificationIllustration />
          <h1 id="verification-title">Verify Your Account</h1>
          <p className="verification-intro">Enter the 6-digit code sent to <strong>{verification.destination}</strong>.</p>
        </header>

        <form className="verification-form" onSubmit={onSubmit}>
          <div className="verification-code-field">
            <span id="verification-code-label">Verification Code</span>
            <div className="verification-digit-grid" role="group" aria-labelledby="verification-code-label" aria-describedby="verification-code-help">
              {digits.map((digit, index) => <input
                key={index}
                ref={(element) => { inputs.current[index] = element }}
                aria-label={`Digit ${index + 1} of 6`}
                aria-invalid={Boolean(error)}
                type="text"
                inputMode="numeric"
                autoComplete={index === 0 ? 'one-time-code' : 'off'}
                pattern="[0-9]"
                maxLength={index === 0 ? 6 : 1}
                value={digit}
                required
                disabled={isSubmitting}
                onChange={(event) => updateDigits(index, event.target.value)}
                onFocus={(event) => event.currentTarget.select()}
                onKeyDown={(event) => handleKeyDown(event, index)}
                onPaste={(event) => { event.preventDefault(); updateDigits(index, event.clipboardData.getData('text')) }}
              />)}
            </div>
          </div>
          <p className="verification-code-notice" id="verification-code-help"><Info size={20} aria-hidden="true" /><span>The code expires in 10 minutes. Use the latest code sent to your account.</span></p>
          {error && <p className="verification-error" role="alert">{error}</p>}
          <button className="verification-submit" disabled={isSubmitting} type="submit"><ShieldCheck size={24} aria-hidden="true" />{isSubmitting ? 'Verifying…' : 'Verify and Sign In'}</button>
        </form>

        <div className="verification-delivery-actions">
          <button type="button" className="verification-resend" disabled={isSubmitting || resendSeconds > 0} onClick={() => onResend()}><RotateCw size={20} aria-hidden="true" />{resendSeconds > 0 ? `Resend in ${resendSeconds}s` : 'Resend code'}</button>
          {verification.available_channels.filter((channel) => channel !== verification.channel).map((channel) => <button key={channel} type="button" className="verification-switch-channel" disabled={isSubmitting || resendSeconds > 0} onClick={() => onResend(channel)}>{channel === 'sms' ? <MessageSquareMore size={20} aria-hidden="true" /> : <Mail size={20} aria-hidden="true" />}Send by {channel === 'sms' ? 'SMS' : 'email'} instead</button>)}
        </div>
        <button className="verification-back" type="button" disabled={isSubmitting} onClick={onBack}><ArrowLeft size={20} aria-hidden="true" />Back to Sign In</button>

        <div className="verification-home-divider"><span /><button type="button" aria-label="Back to home" title="Back to home" onClick={onBackHome}><Home size={20} aria-hidden="true" /></button><span /></div>
        <div className="verification-staff-access"><Users size={22} aria-hidden="true" /><span>Are you a staff member?</span><button type="button" onClick={onRegister}>Register</button></div>
      </div>

      <footer className="verification-footer">
        <a href="#terms"><FileText size={17} aria-hidden="true" />Terms of Service</a>
        <a href="#privacy"><ShieldCheck size={18} aria-hidden="true" />Data Privacy Policy</a>
        <a href="mailto:mediflow.dll@gmail.com" className="verification-support"><CircleHelp size={18} aria-hidden="true" /><span>Need help? <strong>Contact Support</strong></span></a>
      </footer>
    </section>
  </main>
}
