import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'

export default function NotificationDialog({ title, children, onClose }) {
  const headingId = useId()
  const dialog = useRef(null)

  useEffect(() => {
    if (!dialog.current.open) dialog.current.showModal()
  }, [])

  return (
    <dialog className="mc-modal notifications-dialog" ref={dialog} aria-labelledby={headingId} onClose={onClose}>
      <header className="mc-modal-header">
        <h2 id={headingId}>{title}</h2>
        <button className="mc-modal-close" type="button" aria-label="Close dialog" onClick={() => dialog.current.close()}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>
      <div className="mc-modal-body notifications-dialog-body">{children}</div>
    </dialog>
  )
}
