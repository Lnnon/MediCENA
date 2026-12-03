import api, { getShared } from '../api'
import { getStoredUser } from './authUser'
import { filterNotificationsForRole } from './notificationCategories'

const mapNotification = (notification) => ({
  id: notification.id,
  type: notification.notification_type,
  title: notification.title,
  message: notification.message,
  targetPage: notification.target_page || 'notifications',
  objectType: notification.object_type || '',
  objectId: notification.object_id || null,
  read: Boolean(notification.is_read),
  createdAt: notification.created_at,
  actor: notification.actor_detail || null,
  smsStatus: notification.sms_status || 'not_requested',
})

export const fetchNotifications = async () => {
  const role = getStoredUser()?.role
  const response = await getShared('notifications/')
  return filterNotificationsForRole(response.data.map(mapNotification), role)
}

export const markNotificationRead = async (notificationId) => {
  if (!Number.isInteger(Number(notificationId))) return null
  const response = await api.patch(`notifications/${notificationId}/`, { is_read: true })
  return mapNotification(response.data)
}

export const markNotificationsRead = async (notifications) => {
  const unreadIds = new Set(notifications.filter((item) => !item.read).map((item) => item.id))
  const savedIds = [...unreadIds].map(Number).filter((id) => Number.isSafeInteger(id) && id > 0)
  if (savedIds.length) await api.patch('notifications/mark-read/', { ids: savedIds })
  return unreadIds
}

export const fetchNotificationPreferences = async () => (await api.get('notifications/preferences/')).data
export const saveNotificationPreferences = async (data) => (await api.patch('notifications/preferences/', data)).data
export const fetchDeliveryLogs = async () => (await api.get('notifications/delivery-logs/')).data
export const sendAnnouncement = async (data) => (await api.post('notifications/announcements/', data)).data
