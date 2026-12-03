import { useEffect, useState } from 'react'
import {
  Bell, CalendarDays, CheckCheck, Eye, Filter, Inbox, Layers, Megaphone,
  Monitor, Package, Search, Send, Settings, UserRound,
} from 'lucide-react'
import { getStoredUser } from '../../../services/authUser'
import {
  filterNotificationsForRole, getNotificationCategories, getNotificationCategory, getNotificationGroup,
} from '../../../services/notificationCategories'
import NotificationSettings, { SystemAnnouncementForm } from './NotificationSettings'
import NotificationDialog from './NotificationDialog'
import './NotificationsPage.css'

const categories = {
  referral: { label: 'Referral', icon: Send, action: 'View Referral' },
  medicine: { label: 'Medicine', icon: Package, action: 'View Request' },
  patient: { label: 'Patient', icon: UserRound, action: 'View Patient' },
  system: { label: 'System', icon: Monitor, action: 'View Details' },
  announcement: { label: 'Announcement', icon: Megaphone, action: 'View Announcement' },
}
const commonFilters = [
  ['all', 'All Notifications', Layers],
  ['unread', 'Unread', Bell],
]
const relativeTime = new Intl.RelativeTimeFormat('en', { numeric: 'always' })
const clockTime = new Intl.DateTimeFormat('en', { hour: 'numeric', minute: '2-digit' })
const fullDate = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' })

function displayTime(date, now) {
  const minutes = Math.max(0, Math.floor((now - date) / 60000))
  if (minutes === 0) return 'Just now'
  if (minutes < 60) return relativeTime.format(-minutes, 'minute')

  const yesterday = new Date(now)
  yesterday.setDate(yesterday.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${clockTime.format(date)}`
  if (minutes < 1440) return relativeTime.format(-Math.floor(minutes / 60), 'hour')
  return fullDate.format(date)
}

function NotificationsPage({
  notifications = [],
  onNotificationOpen = () => {},
  onMarkAllRead = () => {},
}) {
  const [category, setCategory] = useState('all')
  const [search, setSearch] = useState('')
  const [timeRange, setTimeRange] = useState('')
  const [readStatus, setReadStatus] = useState('')
  const [panel, setPanel] = useState(null)
  const [markingRead, setMarkingRead] = useState(false)
  const [readError, setReadError] = useState('')
  const [now, setNow] = useState(() => Date.now())
  const role = getStoredUser()?.role
  const allowedCategories = getNotificationCategories(role)
  const filters = [
    ...commonFilters,
    ...allowedCategories.map((type) => [type, categories[type].label, categories[type].icon]),
  ]
  const activeCategory = filters.some(([value]) => value === category) ? category : 'all'
  const relevantNotifications = filterNotificationsForRole(notifications, role)

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60000)
    return () => window.clearInterval(timer)
  }, [])

  const counts = { all: relevantNotifications.length, unread: 0, referral: 0, medicine: 0, patient: 0, system: 0 }
  const rows = relevantNotifications.map((notification) => {
    const type = getNotificationCategory(notification)
    const group = getNotificationGroup(notification)
    const date = new Date(notification.createdAt || NaN)
    counts[group] += 1
    if (!notification.read) counts.unread += 1
    return { notification, type, group, date, category: categories[type] }
  })

  const query = search.trim().toLowerCase()
  const firstDate = new Date(now)
  firstDate.setHours(0, 0, 0, 0)
  if (timeRange && timeRange !== 'today') firstDate.setDate(firstDate.getDate() - Number(timeRange) + 1)
  const visible = rows.filter(({ notification, group, date, category: info }) => {
    const isUnread = !notification.read
    return (activeCategory === 'all' || (activeCategory === 'unread' ? isUnread : group === activeCategory))
      && (!readStatus || isUnread === (readStatus === 'unread'))
      && (!timeRange || date >= firstDate)
      && [notification.title, notification.message, info.label].join(' ').toLowerCase().includes(query)
  })

  const openNotification = (notification, type) => {
    if (['surveillance_signal', 'demo_surveillance_signal'].includes(notification.objectType)) {
      onNotificationOpen(notification)
      return
    }
    if (type === 'announcement' || !notification.targetPage || notification.targetPage === 'notifications') {
      setPanel({ title: notification.title, notification })
      onNotificationOpen({ ...notification, targetPage: 'notifications' })
      return
    }
    onNotificationOpen(notification)
  }

  const markAllRead = async () => {
    if (!counts.unread || markingRead) return
    setMarkingRead(true)
    setReadError('')
    try {
      await onMarkAllRead()
    } catch {
      setReadError('Unable to mark notifications as read. Try again.')
    } finally {
      setMarkingRead(false)
    }
  }

  return (
    <section className="notifications-page" aria-label="Notifications">
      <header className="notifications-header">
        <div>
          <h1>Notifications</h1>
          <p>View updates and system alerts for your account.</p>
        </div>
        <div className="notifications-header-actions">
          <button className="notification-button" type="button" onClick={() => setPanel({ title: 'Notification Settings', content: 'settings' })}>
            <Settings size={16} aria-hidden="true" /> Notification Settings
          </button>
          {role === 'cho' && (
            <button className="notification-button notification-button-primary" type="button" onClick={() => setPanel({ title: 'System Announcement', content: 'announcement' })}>
              <Megaphone size={16} aria-hidden="true" /> System Announcement
            </button>
          )}
        </div>
      </header>

      <div className="notifications-summary" aria-label="Notification summary">
        <div><Bell size={21} aria-hidden="true" /><span><strong>{counts.unread}</strong> Unread</span></div>
        <div><Layers size={21} aria-hidden="true" /><span><strong>{counts.all}</strong> Total Notifications</span></div>
      </div>

      <div className="notifications-controls">
        <div className="notifications-tabs">
          <div className="notifications-categories" role="group" aria-label="Notification categories">
            {filters.map(([value, label, Icon]) => (
              <button className="notification-button" type="button" key={value} aria-pressed={activeCategory === value}
                onClick={() => {
                  setCategory(value)
                  if (value === 'unread' && readStatus === 'read') setReadStatus('')
                }}>
                <Icon size={15} aria-hidden="true" /> {label} ({counts[value]})
              </button>
            ))}
          </div>
          <button className="notification-button notifications-mark-read" type="button" disabled={!counts.unread || markingRead} onClick={markAllRead}>
            <CheckCheck size={16} aria-hidden="true" /> {markingRead ? 'Marking as read…' : 'Mark all read'}
          </button>
        </div>
        {readError && <p className="patient-alert" role="alert">{readError}</p>}
        <div className="notifications-filters">
          <label className="notifications-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Search notifications" placeholder="Search notifications..." value={search}
              onChange={(event) => setSearch(event.target.value)} />
          </label>
          <label>
            <CalendarDays size={16} aria-hidden="true" />
            <select aria-label="Notification date range" value={timeRange} onChange={(event) => setTimeRange(event.target.value)}>
              <option value="">All Time</option>
              <option value="today">Today</option>
              <option value="7">Last 7 Days</option>
              <option value="30">Last 30 Days</option>
            </select>
          </label>
          <label>
            <Filter size={16} aria-hidden="true" />
            <select aria-label="Notification read status" value={readStatus} onChange={(event) => {
              const status = event.target.value
              setReadStatus(status)
              if (status === 'read' && category === 'unread') setCategory('all')
            }}>
              <option value="">All Status</option>
              <option value="unread">Unread</option>
              <option value="read">Read</option>
            </select>
          </label>
        </div>
      </div>

      {visible.length ? (
        <ul className="notifications-list">
          {visible.map(({ notification, type, date, category: { label, icon: Icon, action } }) => (
            <li className="notification-card" key={notification.id} data-category={type} data-unread={!notification.read}>
              <span className="notification-unread-dot" role="img" aria-label="Unread" hidden={notification.read} />
              <span className="notification-card-icon"><Icon size={20} aria-hidden="true" /></span>
              <div className="notification-card-message">
                <h2>{notification.title}</h2>
                <p>{notification.message}</p>
              </div>
              <div className="notification-card-date">
                {!Number.isNaN(date.getTime()) && (
                  <time dateTime={date.toISOString()} title={fullDate.format(date)}>
                    <CalendarDays size={14} aria-hidden="true" /> {displayTime(date, now)}
                  </time>
                )}
                {notification.smsStatus && notification.smsStatus !== 'not_requested' && <small>SMS: {notification.smsStatus.replaceAll('_', ' ')}</small>}
              </div>
              <span className="notification-card-category">{label}</span>
              <button className="notification-button notification-card-action" type="button" aria-label={`${action}: ${notification.title}`}
                onClick={() => openNotification(notification, type)}>
                <Eye size={14} aria-hidden="true" /> {action}
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="notifications-empty" role="status">
          <Inbox size={22} aria-hidden="true" />
            <strong>{counts.all ? 'No matching notifications' : 'No notifications yet'}</strong>
            <span>{counts.all ? 'Adjust your search or filters.' : 'New system activity will appear here.'}</span>
        </div>
      )}

      {panel && (
        <NotificationDialog title={panel.title} onClose={() => setPanel(null)}>
          {panel.content === 'settings' && <NotificationSettings />}
          {panel.content === 'announcement' && <SystemAnnouncementForm />}
          {panel.notification && <p className="notification-detail-message">{panel.notification.message}</p>}
        </NotificationDialog>
      )}
    </section>
  )
}

export default NotificationsPage
