import { ClipboardList, FileCheck2, X } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { getApiErrorMessage } from '../../../services/apiErrors'

export default function DocCertificateRequestDialog({ referral, consultationDate, onViewConsultation, onPrepare, onClose }) {
  const dialog = useRef(null)
  const titleId = useId()
  const formId = useId()
  const consultation = referral.consultationRecord
  const [recommendations, setRecommendations] = useState(consultation.certificateRecommendations)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => {
      element.close()
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  const handlePrepare = async (event) => {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    setErrorMessage('')
    try {
      await onPrepare(recommendations.trim())
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to prepare the certificate. Try again.'))
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <dialog ref={dialog} className="mc-modal mc-modal-workflow doc-certificate-request-dialog" aria-labelledby={titleId}
      aria-busy={isSaving} onCancel={(event) => { event.preventDefault(); if (!isSaving) onClose() }}>
      <header className="mc-modal-header">
        <div>
          <h2 id={titleId}>Medical Certificate Request</h2>
          <p>{referral.code}</p>
        </div>
        <button className="mc-modal-close" type="button" aria-label="Close certificate request" disabled={isSaving} onClick={onClose}>
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <form id={formId} className="mc-modal-scroll doc-certificate-request-body" onSubmit={handlePrepare}>
        <dl className="doc-certificate-summary">
          <div><dt>Patient</dt><dd>{referral.patient}</dd></div>
          <div><dt>Consultation date</dt><dd><time dateTime={consultation.consultedAt}>{consultationDate}</time></dd></div>
          <div className="doc-certificate-full"><dt>Recorded diagnosis</dt><dd>{consultation.diagnosis}</dd></div>
          <div className="doc-certificate-full"><dt>Requested purpose</dt><dd>{consultation.certificateRequestPurpose}</dd></div>
        </dl>
        <label className="doc-certificate-recommendations">
          <span>Recommendations / rest period <small>Optional</small></span>
          <textarea rows={3} value={recommendations} onChange={(event) => setRecommendations(event.target.value)} disabled={isSaving} />
        </label>
        {errorMessage && <p className="doc-certificate-error" role="alert">{errorMessage}</p>}
      </form>

      <footer className="mc-modal-actions">
        <button className="mc-modal-secondary" type="button" disabled={isSaving} onClick={onClose}>Close</button>
        <button className="mc-modal-secondary" type="button" disabled={isSaving} onClick={onViewConsultation}>
          <ClipboardList size={16} aria-hidden="true" />View Consultation
        </button>
        <button className="mc-modal-primary" type="submit" form={formId} disabled={isSaving}>
          <FileCheck2 size={16} aria-hidden="true" />{isSaving ? 'Preparing…' : 'Prepare Certificate'}
        </button>
      </footer>
    </dialog>
  )
}
