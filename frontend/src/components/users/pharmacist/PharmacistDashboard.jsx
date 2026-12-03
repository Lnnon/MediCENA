import useDepartmentOverview from '../shared/useDepartmentOverview'
import '../shared/MedicalWorkspace.css'
import { useCallback, useState } from 'react'
import { getStoredUser, getUserDisplayName } from '../../../services/authUser'
import { dispatchMedicineReferralBatch, fetchMedicineInventory, fetchMedicineRequestsForCho, reviewMedicineSupplyReceipt, updateMedicineRequest } from '../../../services/medicines'
import { fetchNotifications, markNotificationRead, markNotificationsRead } from '../../../services/notifications'
import CHOMedicineDistribution from '../cho/CHOMedicineDistribution'
import CHOMedicineRequests from '../cho/CHOMedicineRequests'
import CHOSettings from '../cho/CHOSettings'
import ProfilePage from '../shared/ProfilePage'
import NotificationsPage from '../shared/NotificationsPage'
import { usePageNavigation } from '../shared/pageNavigation'
import ReportsPage from '../shared/ReportsPage'
import PharmacistNavbar from './PharmacistNavbar'
import { fetchPrescriptions } from '../../../services/consultations'
import CompactDashboardHero from '../shared/CompactDashboardHero'
import RoleOverview from '../shared/RoleOverview'
import '../cho/CHOStyle.css'
import './PharmacistStyle.css'
import '../shared/DepartmentWorkspaceUI.css'

const validPages = ['dashboard', 'inventory', 'medicineRequests', 'patientMedicineRequests', 'prescriptions', 'reports', 'profile', 'settings', 'notifications']
const requestTabPages = { patients: 'patientMedicineRequests', prescriptions: 'prescriptions' }

function PharmacistDashboard({ onLogout }) {
  const [page, setPage] = usePageNavigation('dashboard', { role: 'pharmacist' })
  const [inventorySearch, setInventorySearch] = useState('')
  const [inventoryLaunch, setInventoryLaunch] = useState({ revision: 0, lotId: null })
  const selectedRequestTab = Object.keys(requestTabPages).find((tab) => requestTabPages[tab] === page)
  const requestsPage = page === 'medicineRequests' || Boolean(selectedRequestTab)
  const medicinePage = page === 'inventory' || requestsPage
  const title = 'CHO Pharmacy'
  const load = useCallback(async () => {
    const [inventory, requests, notices, prescriptions] = await Promise.all([
      fetchMedicineInventory(), fetchMedicineRequestsForCho(), fetchNotifications(), fetchPrescriptions(),
    ])
    return { data: { inventory, requests, prescriptions }, notices }
  }, [])

  const { data, notifications, setNotifications, error, loading, refreshAfterSave } = useDepartmentOverview(load, { requests: [], inventory: [] })

  const navigate = (target, options) => {
    if (target === 'inventory') {
      setInventorySearch('')
      if (inventoryLaunch.lotId) setInventoryLaunch((current) => ({ revision: current.revision + 1, lotId: null }))
    }
    setPage(target, options)
  }

  const checkInventory = (request) => {
    setInventorySearch(request.medicine)
    setInventoryLaunch((current) => ({ revision: current.revision + 1, lotId: null }))
    setPage('inventory')
  }

  const markAllRead = async () => {
    const readIds = await markNotificationsRead(notifications)
    setNotifications((current) => current.map((item) => readIds.has(item.id) ? { ...item, read: true } : item))
    await refreshAfterSave()
  }

  const updateRequest = async (id, updates) => {
    try {
      const updated = await updateMedicineRequest(id, updates)
      return updated.cho
    } finally {
      await refreshAfterSave()
    }
  }
  const dispatchReferralBatch = async (batchId, items) => {
    try {
      return await dispatchMedicineReferralBatch(batchId, items)
    } finally {
      await refreshAfterSave()
    }
  }
  const reviewSupplyReceipt = async (requestId, receiptId, notes) => {
    try {
      return await reviewMedicineSupplyReceipt(requestId, receiptId, notes)
    } finally {
      await refreshAfterSave()
    }
  }
  const openNotification = async (notification) => {
    await markNotificationRead(notification.id).catch(() => null)
    setNotifications((current) => current.map((item) => item.id === notification.id ? { ...item, read: true } : item))
    if (notification.objectType === 'inventory_expiry' && notification.objectId) {
      setInventorySearch('')
      setInventoryLaunch((current) => ({ revision: current.revision + 1, lotId: notification.objectId }))
      setPage('inventory')
      return
    }
    const target = ['transfers', 'distribution'].includes(notification.targetPage) ? 'medicineRequests' : notification.targetPage
    navigate(validPages.includes(target) ? target : 'dashboard')
  }
  return <div className="medical-workspace cho-shell role-dashboard pharmacist-shell">
    <PharmacistNavbar
      page={requestsPage ? 'medicineRequests' : page}
      onNavigate={navigate}
      onLogout={onLogout}
      currentUserName={getUserDisplayName(getStoredUser())}
      notifications={notifications}
      onNotificationOpen={openNotification}
      onMarkAllRead={markAllRead}
    />
    <main className={medicinePage ? 'cho-main pharmacist-medicine-main' : 'cho-main'}>
      {page === 'dashboard' && <CompactDashboardHero role="pharmacist" onNavigate={navigate} />}
      {error && <p className="patient-alert" role="alert">{error}</p>}
      {page === 'inventory' ? <CHOMedicineDistribution key={inventoryLaunch.revision} initialSearch={inventorySearch}
        initialLotId={inventoryLaunch.lotId} onInventorySaved={refreshAfterSave} onDistribute={() => setPage('medicineRequests')} />
        : requestsPage ? <CHOMedicineRequests
          requests={data.requests}
          inventory={data.inventory}
          prescriptions={data.prescriptions}
          onPrescriptionsSaved={refreshAfterSave}
          onUpdateRequestStatus={updateRequest}
          onDispatchReferralBatch={dispatchReferralBatch}
          onReviewSupplyReceipt={reviewSupplyReceipt}
          onCheckAvailability={checkInventory}
          selectedTab={selectedRequestTab}
          onRequestTabChange={(tab, options) => setPage(requestTabPages[tab] || 'medicineRequests', options)}
        />
        : page === 'reports' ? <ReportsPage role="pharmacist" />
        : page === 'profile' ? <ProfilePage roleLabel={title} />
        : page === 'settings' ? <CHOSettings />
        : page === 'notifications' ? <NotificationsPage notifications={notifications} onNotificationOpen={openNotification} onMarkAllRead={markAllRead} />
        : <RoleOverview role="pharmacist" data={data} loading={loading} onNavigate={navigate} />}
    </main>
  </div>
}

export default PharmacistDashboard
