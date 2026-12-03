import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import PatientPortalPreview from './PatientPortalPreview'
import { installPreviewData } from './previewData'
import '../../index.css'
import '../../App.css'
import '../../components/users/cho/CHOStyle.css'
import '../../components/users/cho/CHOProfileLayout.css'
import '../../components/users/shared/SidebarNavigation.css'
import '../../components/users/shared/WorkspaceHeaderControls.css'
import '../../mobile.css'
import '../../components/users/shared/CompactWorkspace.css'
import '../../components/users/shared/ModalSystem.css'
import '../../components/users/shared/SearchFields.css'
import '../../components/users/shared/TextCase.css'
import './PatientPortalPreview.css'
import './PatientPageLayouts.css'
import './PatientListPreviews.css'

installPreviewData()

createRoot(document.getElementById('root')).render(
  <StrictMode><PatientPortalPreview /></StrictMode>,
)
