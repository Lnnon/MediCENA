import { CircleCheck, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { SuccessToastContext } from './appToast'
import './SuccessToast.css'

function getToastHost() {
  // Native modals make controls outside them inert. Keep the toast dismissible above the active modal.
  return document.activeElement?.closest('dialog:modal') || [...document.querySelectorAll('dialog:modal')].at(-1) || document.body
}

function subscribeToDialogChanges(onChange) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.body, { subtree: true, childList: true, attributeFilter: ['open'] })
  return () => observer.disconnect()
}

function SuccessToast({ notification, onDismiss }) {
  const host = useSyncExternalStore(subscribeToDialogChanges, getToastHost)
  const toast = useRef(null)
  const previousFocus = useRef(null)

  const dismiss = useCallback(() => {
    if (toast.current?.contains(document.activeElement)) {
      const activeHost = toast.current.parentElement
      const previous = previousFocus.current
      if (previous?.isConnected && previous !== document.body && activeHost.contains(previous)) {
        previous.focus({ preventScroll: true })
      } else if (activeHost instanceof HTMLDialogElement) {
        activeHost.querySelector('.mc-modal-close')?.focus({ preventScroll: true })
      }
    }
    onDismiss(notification)
  }, [notification, onDismiss])

  useEffect(() => {
    const timeout = window.setTimeout(dismiss, 5000)
    return () => window.clearTimeout(timeout)
  }, [dismiss])

  return createPortal(
    <div ref={toast} className="app-success-toast">
      <CircleCheck size={17} aria-hidden="true" />
      <div role="status">
        <strong>Successfully saved!</strong>
        <span>{notification.message}</span>
      </div>
      <button type="button" aria-label="Dismiss success notification" onFocus={(event) => { previousFocus.current = event.relatedTarget }}
        onClick={dismiss}>
        <X size={15} aria-hidden="true" />
      </button>
    </div>,
    host,
  )
}

export default function SuccessToastProvider({ children }) {
  const [notification, setNotification] = useState(null)
  const showSuccess = useCallback((message) => setNotification({ message }), [])
  const dismiss = useCallback((shown) => setNotification((current) => current === shown ? null : current), [])

  return (
    <SuccessToastContext.Provider value={showSuccess}>
      {children}
      {notification && <SuccessToast notification={notification} onDismiss={dismiss} />}
    </SuccessToastContext.Provider>
  )
}
