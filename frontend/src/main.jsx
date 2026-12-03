import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import './mobile.css'
import './components/users/shared/CompactWorkspace.css'
import './components/LandingResponsive.css'
import './components/users/shared/ModalSystem.css'
import './components/users/shared/SearchFields.css'
import './components/users/shared/TextCase.css'
import { registerServiceWorker } from './services/pwa'
import { installUppercaseFields } from './services/textCase'

registerServiceWorker()
const removeUppercaseFields = installUppercaseFields()
if (import.meta.hot) import.meta.hot.dispose(removeUppercaseFields)

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
