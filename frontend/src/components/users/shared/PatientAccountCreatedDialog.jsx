import { useEffect, useRef, useState } from 'react'
import { Check, Download, Info, Layers3, LockKeyhole, MapPin, Printer, UserRound, X } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import logo from '../../../assets/logo.png'
import { getPatientAccountCode } from '../../../services/patients'
import './PatientAccountCreatedDialog.css'

const createdDateFor = (account) => {
  if (!account.createdAt) return new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date())
  return new Intl.DateTimeFormat('en-PH', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Manila' }).format(new Date(account.createdAt))
}

export default function PatientAccountCreatedDialog({ patientAccount, onClose }) {
  const previousTitle = useRef(null)
  const qrRef = useRef(null)
  const [isDownloading, setIsDownloading] = useState(false)
  const [pdfError, setPdfError] = useState('')
  const accountCode = patientAccount.accountCode || getPatientAccountCode(patientAccount)
  const isNewAccount = !patientAccount.wasExistingRecord
  const hasTemporaryPassword = Boolean(patientAccount.generatedPassword)
  const changeOnFirstLogin = hasTemporaryPassword || patientAccount.mustChangePassword

  useEffect(() => {
    const restoreTitle = () => {
      if (previousTitle.current === null) return
      document.title = previousTitle.current
      previousTitle.current = null
    }
    window.addEventListener('afterprint', restoreTitle)
    return () => {
      window.removeEventListener('afterprint', restoreTitle)
      restoreTitle()
    }
  }, [])

  const printSlip = () => {
    previousTitle.current ??= document.title
    document.title = `MediCena_Patient_Account_${accountCode}`
    window.print()
  }

  const downloadSlip = async () => {
    setIsDownloading(true)
    setPdfError('')
    try {
      const { jsPDF } = await import('jspdf')
      const svg = qrRef.current?.querySelector('svg')
      if (!svg) throw new Error('The account QR code is not available.')
      const image = new Image()
      const svgUrl = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(svg)], { type: 'image/svg+xml;charset=utf-8' }))
      const qrImage = await new Promise((resolve, reject) => {
        image.onload = () => resolve(image)
        image.onerror = () => reject(new Error('The account QR code could not be prepared.'))
        image.src = svgUrl
      }).finally(() => URL.revokeObjectURL(svgUrl))
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth || 512
      canvas.height = image.naturalHeight || 512
      canvas.getContext('2d').drawImage(qrImage, 0, 0, canvas.width, canvas.height)

      const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' })
      const x = 16, y = 20, width = 178, height = 142
      pdf.setFillColor(247, 251, 255)
      pdf.roundedRect(x, y, width, height, 4, 4, 'F')
      pdf.setDrawColor(108, 157, 210)
      pdf.setLineWidth(.5)
      pdf.roundedRect(x, y, width, height, 4, 4, 'S')
      pdf.setFillColor(13, 111, 194)
      pdf.roundedRect(25, 28, 15, 15, 3, 3, 'F')
      pdf.setFillColor(255, 255, 255)
      pdf.roundedRect(31, 30.5, 3, 10, 1, 1, 'F')
      pdf.roundedRect(27.5, 34, 10, 3, 1, 1, 'F')
      pdf.setTextColor(20, 51, 86)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(20)
      pdf.text('MediCena', 45, 34)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(10)
      pdf.setTextColor(66, 91, 119)
      pdf.text('Patient Account Slip', 45, 40)
      pdf.setFillColor(235, 242, 251)
      pdf.roundedRect(145, 25, 40, 22, 3, 3, 'F')
      pdf.setFontSize(8)
      pdf.text('Account Code', 165, 32, { align: 'center' })
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(11)
      pdf.setTextColor(20, 51, 86)
      pdf.text(accountCode, 165, 41, { align: 'center' })
      pdf.setDrawColor(190, 213, 237)
      pdf.line(25, 51, 185, 51)
      pdf.setFont('helvetica', 'bold')
      pdf.setFontSize(14)
      pdf.text('Patient Account Details', 25, 61)

      const details = [
        ['Patient', patientAccount.name, true],
        ['Username', patientAccount.username],
        [hasTemporaryPassword ? 'Temporary Password' : 'Password', patientAccount.generatedPassword || 'Existing password unchanged'],
        ['Barangay', patientAccount.barangay || 'Not provided'],
        ['Created Date', createdDateFor(patientAccount)],
      ]
      details.forEach(([label, value, uppercase], index) => {
        const rowY = 73 + index * 10
        pdf.setFont('helvetica', 'normal')
        pdf.setFontSize(9)
        pdf.setTextColor(70, 96, 125)
        pdf.text(label, 26, rowY)
        pdf.text(':', 62, rowY)
        pdf.setFont('helvetica', uppercase ? 'bold' : 'normal')
        pdf.setFontSize(10)
        pdf.setTextColor(24, 45, 72)
        pdf.text(String(value || ''), 67, rowY, { maxWidth: 69 })
      })
      pdf.setDrawColor(190, 213, 237)
      pdf.line(142, 64, 142, 117)
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 149, 68, 34, 34)
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(8)
      pdf.setTextColor(60, 85, 112)
      pdf.text(accountCode, 166, 107, { align: 'center' })
      pdf.setFillColor(232, 243, 255)
      pdf.roundedRect(24, 128, 162, 23, 3, 3, 'F')
      pdf.setFillColor(13, 111, 194)
      pdf.circle(31, 139.5, 2, 'F')
      pdf.setFont('helvetica', 'normal')
      pdf.setFontSize(9)
      pdf.setTextColor(50, 82, 115)
      const slipNote = hasTemporaryPassword
        ? 'Change the temporary password at first sign-in. Use the account code to find this record in the patient list.'
        : 'Use the account code to find this record in the patient list.'
      pdf.text(pdf.splitTextToSize(slipNote, 143), 37, 137.5)
      pdf.save(`MediCena_Patient_Account_${accountCode}.pdf`)
    } catch {
      setPdfError('The PDF could not be created. Use Print and choose Save as PDF instead.')
    } finally {
      setIsDownloading(false)
    }
  }

  return (
    <div className="patient-modal-backdrop patient-account-created-backdrop" role="presentation">
      <section aria-modal="true" role="dialog" className="mc-modal mc-modal-workflow patient-modal patient-account-created-modal" aria-label="Patient account details">
        <header className="mc-modal-header patient-account-created-header">
          <span className="patient-account-success-icon"><Check size={34} aria-hidden="true" /></span>
          <div>
            <span className="patient-account-eyebrow">Patient Registration</span>
            <h2>{isNewAccount ? 'Patient Account Created' : 'Patient Record Found'}</h2>
            <p>{isNewAccount ? 'The patient login credentials were successfully generated.' : 'The existing patient record was matched. No new login credentials were created.'}</p>
          </div>
          <button className="mc-modal-close" type="button" aria-label="Close patient account details" onClick={onClose}>
            <X size={20} />
          </button>
        </header>

        <div className="mc-modal-scroll patient-account-created-content">
          <section className="patient-account-credentials" aria-label="Patient login credentials">
            <div className="patient-account-detail-card">
              <span className="patient-account-detail-icon"><UserRound size={22} /></span>
              <div><span>Patient</span><strong className="patient-account-credential-name">{patientAccount.name}</strong></div>
            </div>
            <div className="patient-account-detail-card">
              <span className="patient-account-detail-icon"><UserRound size={22} /></span>
              <div><span>Username</span><strong className="patient-account-username">{patientAccount.username}</strong></div>
            </div>
            <div className="patient-account-detail-card patient-account-password-card">
              <span className="patient-account-detail-icon"><LockKeyhole size={22} /></span>
              <div><span>{hasTemporaryPassword ? 'Temporary Password' : 'Password'}</span>
                <strong className="patient-account-password">{patientAccount.generatedPassword || 'Existing password was not changed'}</strong>
              </div>
              {changeOnFirstLogin && <span className="patient-account-first-login"><Info size={16} />Change on first login</span>}
            </div>
            <div className="patient-account-detail-card">
              <span className="patient-account-detail-icon"><MapPin size={22} /></span>
              <div><span>Barangay</span><strong>{patientAccount.barangay || 'Not provided'}</strong></div>
            </div>
            <div className="patient-account-detail-card patient-account-record-note">
              <span className="patient-account-detail-icon"><Layers3 size={22} /></span>
              <div><span>Record Status</span><p>{hasTemporaryPassword
                ? 'A temporary password was generated. The patient will be asked to set a new password at first sign-in.'
                : 'The existing account password stays unchanged. The original password cannot be viewed again.'}</p></div>
            </div>
          </section>

          <article className="patient-account-slip" aria-label="Printable patient account slip">
            <header className="patient-account-slip-header">
              <div className="patient-account-slip-brand"><img src={logo} alt="" /><div><strong>MediCena</strong><span>Patient Account Slip</span></div></div>
              <div className="patient-account-code"><span>Account Code</span><strong>{accountCode}</strong></div>
            </header>
            <h3>Patient Account Details</h3>
            <div className="patient-account-slip-body">
              <dl>
                <div><dt>Patient</dt><dd className="patient-slip-name">{patientAccount.name}</dd></div>
                <div><dt>Username</dt><dd className="patient-slip-username">{patientAccount.username}</dd></div>
                <div><dt>{hasTemporaryPassword ? 'Temporary Password' : 'Password'}</dt><dd className="patient-slip-password">{patientAccount.generatedPassword || 'Existing password unchanged'}</dd></div>
                <div><dt>Barangay</dt><dd>{patientAccount.barangay || 'Not provided'}</dd></div>
                <div><dt>Created Date</dt><dd>{createdDateFor(patientAccount)}</dd></div>
              </dl>
              <div className="patient-account-qr-wrap" ref={qrRef}><QRCodeSVG value={accountCode} size={148} level="M" includeMargin title={`Patient account code ${accountCode}`} /><span>{accountCode}</span></div>
            </div>
            <div className="patient-account-slip-note"><Info size={18} /><span>Use the account code to find this record in the patient list.</span></div>
            <span className="patient-account-slip-wave" aria-hidden="true" />
          </article>
        </div>

        <footer className="mc-modal-actions patient-account-created-actions">
          {pdfError && <p className="patient-account-pdf-error" role="alert">{pdfError}</p>}
          <button className="mc-modal-button mc-modal-secondary" type="button" onClick={onClose}>Close</button>
          <button className="mc-modal-button mc-modal-secondary patient-account-download" type="button" disabled={isDownloading} onClick={downloadSlip}>{isDownloading ? <span>Preparing PDF…</span> : <><Download size={17} />Download PDF</>}</button>
          <button className="mc-modal-button mc-modal-primary" type="button" onClick={printSlip}><Printer size={17} />Print</button>
        </footer>
      </section>
    </div>
  )
}
