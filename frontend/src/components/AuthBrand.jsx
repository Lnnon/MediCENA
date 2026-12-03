import logo from '../assets/logo.png'
import './AuthTheme.css'

export default function AuthBrand() {
  return <div className="auth-brand">
    <img className="auth-brand-logo" src={logo} alt="MediCENA" />
    <p className="auth-brand-caption">City Health Office <span aria-hidden="true">•</span> Lucena City</p>
  </div>
}
