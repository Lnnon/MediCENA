import { useEffect, useId, useRef, useState } from 'react'
import { Bell, CalendarDays, CheckCheck, List, Megaphone, Monitor, Pill, Send, UserRound } from 'lucide-react'
import { getNotificationCategory } from '../../../services/notificationCategories'
import { WorkspaceNotificationButton } from './WorkspaceHeaderControls'
import './WorkspaceNotifications.css'

const categoryIcons = {
  announcement: Megaphone,
  medicine: Pill,
  patient: UserRound,
  referral: Send,
  system: Monitor,
}

export default function WorkspaceNotifications({
  notifications, unreadCount, onNotificationOpen, onViewAllNotifications, onMarkAllRead,
}) {
  const [open, setOpen] = useState(false)
  const [markingRead, setMarkingRead] = useState(false)
  const [readError, setReadError] = useState('')
  const id = useId()
  const dropdown = useRef(null)

  useEffect(() => {
    if (!open) return
    const closeOutside = (event) => {
      if (!dropdown.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  function close() {
    setOpen(false)
    dropdown.current?.querySelector('.workspace-notification')?.focus()
  }

  async function markAllRead() {
    if (!unreadCount || markingRead) return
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
    <div className="workspace-notifications" ref={dropdown}
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault()
          close()
        }
      }}>
      <WorkspaceNotificationButton unreadCount={unreadCount} expanded={open} controls={open ? id : undefined}
        onClick={() => setOpen(!open)} />
      {open && (
        <section className="workspace-notifications-panel" id={id} aria-labelledby={`${id}-title`}>
          <div className="workspace-notifications-heading">
            <Bell size={21} aria-hidden="true" />
            <h2 id={`${id}-title`}>Notifications</h2>
            <span>{unreadCount} new</span>
          </div>
          <div className="workspace-notifications-list" role="region" aria-label="Recent notifications" tabIndex={0}>
            {notifications.length ? (
              <ul>
                {notifications.slice(0, 8).map((notification) => {
                  const category = getNotificationCategory(notification)
                  const Icon = categoryIcons[category] || Bell
                  const date = new Date(notification.createdAt || NaN)
                  return (
                    <li key={notification.id}>
                      <button type="button" className="workspace-notifications-item" data-unread={!notification.read}
                        onClick={() => { close(); onNotificationOpen(notification) }}>
                        <span className="workspace-notifications-dot" aria-hidden="true" />
                        <span className="workspace-notifications-icon" data-category={category}><Icon size={21} aria-hidden="true" /></span>
                        <span className="workspace-notifications-copy">
                          <strong>{!notification.read && <span className="workspace-notifications-sr-only">Unread: </span>}{notification.title}</strong>
                          <span>{notification.message}</span>
                          {!Number.isNaN(date.getTime()) && (
                            <time dateTime={date.toISOString()}><CalendarDays size={13} aria-hidden="true" />{date.toLocaleString()}</time>
                          )}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            ) : <p className="workspace-notifications-empty">No notifications yet.</p>}
          </div>
          <footer className="workspace-notifications-footer">
            {readError && <p role="alert">{readError}</p>}
            <button type="button" onClick={() => { close(); onViewAllNotifications() }}>
              <List size={16} aria-hidden="true" /> View all notifications
            </button>
            <button type="button" className="workspace-notifications-mark-read" aria-disabled={!unreadCount || markingRead} onClick={markAllRead}>
              <CheckCheck size={15} aria-hidden="true" /> {markingRead ? 'Marking as read…' : 'Mark all as read'}
            </button>
          </footer>
        </section>
      )}
    </div>
  )
}
