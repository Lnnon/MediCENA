import { useEffect, useState } from 'react'
import LandingPage from './components/LandingPage'
import Login from './components/Login'
import StaffRegistration from './components/StaffRegistration'
import PasswordReset from './components/PasswordReset'
import InstallPwaButton from './components/InstallPwaButton'
import PageLoadingProvider from './components/users/shared/PageLoadingProvider'
import SuccessToastProvider from './components/users/shared/SuccessToastProvider'
import { usePageNavigation } from './components/users/shared/pageNavigation'
import BHCDashboard from './components/users/bhc/BHCDashboard'
import CHODashboard from './components/users/cho/CHODashboard'
import DocDashboard from './components/users/doctor/DocDashboard'
import PatientReferral from './components/users/patients/PatientReferral'
import PatientFirstLoginPassword from './components/users/patients/PatientFirstLoginPassword'
import OPDDashboard from './components/users/opd/OPDDashboard'
import PharmacistDashboard from './components/users/pharmacist/PharmacistDashboard'
import { clearSession, getAccessToken, getStoredUser, SESSION_EXPIRED_EVENT } from './services/authUser'
import { sendHeartbeat } from './services/users'
import { publicPage } from './services/pageRoutes'
import './App.css'
import './components/users/shared/SidebarNavigation.css'
import './components/users/shared/WorkspaceHeaderControls.css'

function readPasswordResetLink() {
  if (!window.location.hash.startsWith('#reset-password?')) return null
  const params = new URLSearchParams(window.location.hash.slice('#reset-password?'.length))
  return { uid: params.get('uid') || '', token: params.get('token') || '' }
}

function getInitialPage() {
  if (readPasswordResetLink()) return 'passwordReset'
  if (!getAccessToken() || !localStorage.getItem('user')) return publicPage(window.location)
  const user = getStoredUser()
  if (!user) {
    clearSession()
    return publicPage(window.location)
  }
  if (user.role === 'patient' && user.must_change_password) return 'patientFirstLoginPassword'
  return user.role || 'landing'
}

function Application() {
  const [resetLink, setResetLink] = useState(readPasswordResetLink)
  const [resetUsername, setResetUsername] = useState('')
  const [page, setPage] = usePageNavigation(getInitialPage, { application: true })
  const openLogin = () => {
    setPage('login', { loading: false })
  }
  const openRegistration = () => {
    // The native phone camera can cause the browser tab to reload on return.
    setPage('register', { loading: false })
  }
  const leavePasswordReset = () => {
    setResetLink(null)
    clearSession()
    openLogin()
  }

  useEffect(() => {
    const openResetLink = () => {
      const link = readPasswordResetLink()
      setResetLink(link)
      if (link) {
        setPage('passwordReset', { loading: false })
      }
    }
    window.addEventListener('hashchange', openResetLink)
    window.addEventListener('popstate', openResetLink)
    return () => {
      window.removeEventListener('hashchange', openResetLink)
      window.removeEventListener('popstate', openResetLink)
    }
  }, [setPage])

  useEffect(() => {
    const dashboardPages = ['bhc', 'cho', 'opd', 'pharmacist', 'doctor', 'patient']

    if (!dashboardPages.includes(page) || !getAccessToken()) return undefined

    const heartbeat = () => {
      sendHeartbeat().catch(() => {})
    }

    heartbeat()
    const intervalId = window.setInterval(heartbeat, 20000)

    return () => window.clearInterval(intervalId)
  }, [page])

  useEffect(() => {
    const handleSessionExpired = () => {
      setPage('login', { loading: false })
    }

    window.addEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)

    return () => {
      window.removeEventListener(SESSION_EXPIRED_EVENT, handleSessionExpired)
    }
  }, [setPage])

  const handleLogout = () => {
    clearSession()
    openLogin()
  }

  if (page === 'login') {
    return (
      <div className="app">
        <InstallPwaButton />
        <Login onBackHome={() => setPage('landing', { loading: false })} onLogin={(role, user) => setPage(role === 'patient' && user?.must_change_password ? 'patientFirstLoginPassword' : role, { loading: false })}
          onRegister={openRegistration}
          onForgotPassword={(username) => {
            setResetLink(null)
            setResetUsername(username)
            setPage('passwordReset', { loading: false })
          }} />
      </div>
    )
  }

  if (page === 'register') return <StaffRegistration onBack={openLogin} />
  if (page === 'patientFirstLoginPassword') {
    return <PatientFirstLoginPassword onComplete={() => setPage('patient', { loading: false })} onLogout={handleLogout} />
  }
  if (page === 'passwordReset') {
    return <PasswordReset key={resetLink?.token || 'request'} initialUsername={resetUsername} resetLink={resetLink} onBack={leavePasswordReset} />
  }

  if (page === 'bhc') {
    return (
      <>
        <InstallPwaButton />
        <BHCDashboard onLogout={handleLogout} />
      </>
    )
  }

  if (page === 'cho') {
    return (
      <>
        <InstallPwaButton />
        <CHODashboard onLogout={handleLogout} />
      </>
    )
  }

  if (page === 'opd') {
    return <><InstallPwaButton /><OPDDashboard onLogout={handleLogout} /></>
  }

  if (page === 'pharmacist') {
    return <><InstallPwaButton /><PharmacistDashboard onLogout={handleLogout} /></>
  }

  if (page === 'doctor') {
    return (
      <>
        <InstallPwaButton />
        <DocDashboard onLogout={handleLogout} />
      </>
    )
  }

  if (page === 'patient') {
    return (
      <>
        <InstallPwaButton />
        <PatientReferral onLogout={handleLogout} />
      </>
    )
  }

  return (
    <div className="app">
      <InstallPwaButton />
      <LandingPage onSignIn={openLogin} />
    </div>
  )
}

export default function App() {
  return (
    <PageLoadingProvider>
      <SuccessToastProvider>
        <Application />
      </SuccessToastProvider>
    </PageLoadingProvider>
  )
}
