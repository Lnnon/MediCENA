// Categories follow the pages available in each workspace.
const workspaceCategories = {
  cho: ['referral', 'medicine', 'patient', 'system'],
  bhc: ['referral', 'medicine', 'patient', 'system'],
  opd: ['referral', 'system'],
  doctor: ['referral', 'patient', 'system'],
  pharmacist: ['medicine', 'system'],
  patient: ['referral', 'medicine', 'system'],
}

export function getNotificationCategories(role) {
  return Object.hasOwn(workspaceCategories, role) ? workspaceCategories[role] : ['system']
}

export function getNotificationCategory(notification) {
  if (notification.objectType?.startsWith('announcement:')) return 'announcement'
  if (notification.type === 'incoming-referral') return 'referral'
  return notification.type
}

export function getNotificationGroup(notification) {
  const category = getNotificationCategory(notification)
  return category === 'announcement' ? 'system' : category
}

export function filterNotificationsForRole(notifications, role) {
  const allowed = getNotificationCategories(role)
  return notifications.filter((notification) => allowed.includes(getNotificationGroup(notification)))
}
