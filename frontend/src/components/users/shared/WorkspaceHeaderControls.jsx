import { useEffect, useId, useRef, useState } from 'react'
import { Bell, ChevronDown, LogOut, Settings, UserRound } from 'lucide-react'
import { getStoredUser } from '../../../services/authUser'
import ProfileAvatar from './ProfileAvatar'

export function WorkspaceNotificationButton({ unreadCount, expanded, controls, onClick }) {
  return (
    <button
      className="workspace-notification"
      type="button"
      aria-label={`Notifications, ${unreadCount} unread`}
      aria-expanded={expanded}
      aria-controls={controls}
      onClick={onClick}
    >
      <Bell size={21} aria-hidden="true" />
      {unreadCount > 0 && (
        <span className="workspace-notification-count" aria-hidden="true">
          {unreadCount > 99 ? '99+' : unreadCount}
        </span>
      )}
    </button>
  )
}

export function WorkspaceAccountMenu({ name, onProfile, onSettings, onLogout, activePage }) {
  const [user] = useState(getStoredUser)
  const [open, setOpen] = useState(false)
  const id = useId()
  const dropdown = useRef(null)
  const trigger = useRef(null)

  useEffect(() => {
    if (!open) return

    const closeOutside = (event) => {
      if (!dropdown.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('pointerdown', closeOutside)
    return () => document.removeEventListener('pointerdown', closeOutside)
  }, [open])

  function choose(action) {
    setOpen(false)
    trigger.current?.focus()
    action()
  }

  return (
    <div
      ref={dropdown}
      className="workspace-account-dropdown"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') {
          event.preventDefault()
          setOpen(false)
          trigger.current?.focus()
        }
      }}
    >
      <button
        ref={trigger}
        className="workspace-account"
        type="button"
        aria-label={`Account options for ${name}`}
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((previous) => !previous)}
      >
        <ProfileAvatar user={user} className="workspace-account-avatar" />
        <span className="workspace-account-name">{name}</span>
        <ChevronDown className="workspace-account-chevron" size={15} aria-hidden="true" />
      </button>
      <div id={id} className="workspace-account-menu" hidden={!open}>
        <button type="button" aria-current={activePage === 'profile' ? 'page' : undefined} onClick={() => choose(onProfile)}><UserRound size={16} aria-hidden="true" />Profile</button>
        {onSettings && <button type="button" aria-current={activePage === 'settings' ? 'page' : undefined} onClick={() => choose(onSettings)}><Settings size={16} aria-hidden="true" />Settings</button>}
        <button type="button" className="workspace-account-logout" onClick={() => choose(onLogout)}><LogOut size={16} aria-hidden="true" />Logout</button>
      </div>
    </div>
  )
}
