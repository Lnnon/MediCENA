import { useEffect, useRef } from 'react'
import { X } from 'lucide-react'

export default function TrackChartDialog({ title, patient, onClose, className = '', children }) {
  const dialog = useRef(null)
  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => element.close()
  }, [])

  function close() {
    dialog.current.close()
    onClose()
  }

  return (
    <dialog
      ref={dialog}
      className={`mc-modal track-chart-dialog ${className}`}
      aria-label={title}
      onCancel={(event) => { event.preventDefault(); close() }}
    >
      <header className="mc-modal-header">
        <div><span>{patient}</span><h2>{title}</h2></div>
        <button className="mc-modal-close" type="button" aria-label="Close popup" onClick={close}><X size={18} /></button>
      </header>
      {children}
    </dialog>
  )
}
