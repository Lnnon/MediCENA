import { useEffect, useId, useRef } from 'react'
import { X } from 'lucide-react'

export default function BHCRequestDetailsDialog({ title, context, requestCode, label, className = '', scrollBody = false, children, actions, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  return (
    <dialog ref={dialog} className={`mc-modal patient-modal bhc-request-view-sheet${scrollBody ? ' mc-modal-workflow' : ''} ${className}`} aria-label={label}
      aria-labelledby={titleId} onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="mc-modal-header">
        <div>
          <span className="bhc-request-sheet-eyebrow">Barangay Health Center · {context}</span>
          <h2 id={titleId}>{title}</h2>
          {requestCode && <p className="bhc-request-sheet-code">Request ID: {requestCode}</p>}
        </div>
        <button className="mc-modal-close" type="button" aria-label="Close request details" onClick={onClose}><X size={18} /></button>
      </header>
      <div className={`bhc-request-sheet-body ${scrollBody ? 'mc-modal-scroll' : 'mc-modal-body'}`}>{children}</div>
      <footer className="mc-modal-actions patient-form-actions">
        <button className="mc-modal-button mc-modal-secondary bhc-request-sheet-button" type="button" onClick={onClose}>Close</button>
        {actions}
      </footer>
    </dialog>
  )
}
