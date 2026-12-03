import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Building2, CalendarDays, ClipboardList, Hospital, Layers, Pill, Printer, Stethoscope, UserRound } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import { medicineReferralBatchCode } from '../../../services/medicines'
import './BHCReferralStub.css'

const referralDate = new Intl.DateTimeFormat('en-PH', {
  dateStyle: 'medium',
  timeZone: 'Asia/Manila',
})

export function BHCMedicineReferralStub(props) {
  return <BHCReferralStub {...props} to="City Health Office Pharmacy" />
}

export function PatientMedicineReferralStub({ request, requests = [request], onClose }) {
  const batchId = request.pharmacyRequest.referralBatchId
  if (batchId) {
    const lines = requests.filter((item) => item.pharmacyRequest?.referralBatchId === batchId)
    const medicines = (lines.length ? lines : [request]).map((item) => {
      const reviewed = item.pharmacyRequest.reviewedMedicine
      return {
        backendId: item.backendId,
        medicineName: reviewed?.name || item.medicineName,
        type: reviewed?.type ?? item.type,
        dosage: reviewed?.dosage ?? item.dosage,
        quantity: item.pharmacyRequest.quantity,
      }
    })
    return <BHCMedicineReferralStub code={medicineReferralBatchCode(batchId)} patient={request.patientName}
      medicines={medicines} date={request.pharmacyRequest.createdAt} from={request.facility} onClose={onClose} />
  }
  return <BHCMedicineReferralStub code={request.id} patient={request.patientName}
    medicine={request.medicineName} quantity={request.pharmacyRequest.quantity}
    date={request.pharmacyRequest.createdAt || request.updatedAt} from={request.facility} onClose={onClose} />
}

export function PatientMedicineRequestStub({ group, onClose }) {
  const request = group.items[0]
  return <BHCReferralStub code={group.id} patient={request.patientName} medicines={group.items}
    date={group.createdAt} to={request.facility} isMedicineRequest onClose={onClose} />
}

export function BHCMedicalReferralStub({ referral, onClose }) {
  return <BHCReferralStub code={referral.code} patient={referral.localPatient?.name || referral.patient}
    specialty={referral.specialty} date={referral.date} from={referral.referredFrom}
    to={referral.referredTo} isWalkIn={referral.isWalkIn} onClose={onClose} />
}

export function MedicalReferralStubPreview({ referral }) {
  return <ReferralStubDocument code={referral.code} patient={referral.localPatient?.name || referral.patient}
    specialty={referral.specialty} date={referral.date} from={referral.referredFrom}
    to={referral.referredTo} isWalkIn={referral.isWalkIn} />
}

function ReferralStubDocument({ code, patient, specialty, medicine, quantity, medicines, date, from, to, isMedicineRequest = false, isWalkIn = false, titleId }) {
  const isMedicine = Boolean(medicine || medicines)
  const title = isMedicineRequest ? 'Medicine Request Stub' : isMedicine ? 'Medicine Referral Stub' : isWalkIn ? 'OPD Visit Stub' : 'Medical Referral Stub'
  const submittedAt = date ? new Date(date) : null
  const displayDate = submittedAt && Number.isFinite(submittedAt.getTime()) ? referralDate.format(submittedAt) : 'Unavailable'
  const medicineRows = medicines ? [
    [Pill, isMedicineRequest ? 'Requested Medicines' : 'Referred Medicines', <ul className="bhc-referral-stub-medicines">
      {medicines.map((item) => (
        <li key={item.backendId}>{[item.medicineName, item.type, item.dosage, `Qty ${item.quantity}`].filter(Boolean).join(' · ')}</li>
      ))}
    </ul>],
  ] : [[Pill, 'Medicine', medicine], [Layers, 'Quantity', quantity]]
  const rows = isMedicineRequest ? [
    [UserRound, 'Patient', patient],
    ...medicineRows,
    [CalendarDays, 'Date Requested', displayDate],
    [Building2, 'Barangay Health Center', to],
  ] : [
    [UserRound, 'Patient', patient],
    ...(isMedicine ? medicineRows : [[Stethoscope, 'Specialty', specialty]]),
    [CalendarDays, 'Date Referred', displayDate],
    [Building2, isWalkIn ? 'Visit Source' : 'From (BHC)', from],
    [ClipboardList, 'To (CHO)', to],
  ]

  return <article className="bhc-referral-stub">
        <header className="bhc-referral-stub-banner">
          <Hospital size={40} aria-hidden="true" />
          <div>
            <h2 id={titleId} tabIndex={titleId ? -1 : undefined}>{title}</h2>
            <p>{isMedicineRequest ? 'Patient to Barangay Health Center' : isMedicine ? 'BHC to CHO Pharmacy' : isWalkIn ? 'Outpatient Department' : 'BHC to City Health Office'}</p>
          </div>
        </header>

        <div className="bhc-referral-stub-body">
          <div className="bhc-referral-stub-reference">
            <div className="bhc-referral-stub-code">
              <span>{isMedicineRequest ? 'Request Code' : 'Referral Code'}</span>
              <strong>{code}</strong>
            </div>
            <div className="bhc-referral-stub-qr">
              <QRCodeSVG value={code} size={160} level="M" marginSize={4} title={`${isMedicineRequest ? 'Request' : 'Referral'} code ${code}`} />
            </div>
          </div>

          <dl className="bhc-referral-stub-details">
            {rows.map(([Icon, label, value]) => (
              <div key={label}>
                <dt><Icon size={19} aria-hidden="true" />{label}</dt>
                <dd>{value ?? 'Unavailable'}</dd>
              </div>
            ))}
          </dl>
        </div>
      </article>
}

function BHCReferralStub({ onClose, ...props }) {
  const dialogRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const dialog = dialogRef.current
    const previousFocus = document.activeElement
    dialog.showModal()
    dialog.querySelector('.bhc-referral-stub-banner h2').focus({ preventScroll: true })
    dialog.scrollTop = 0
    return () => {
      dialog.close()
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  return createPortal(
    <dialog className="bhc-referral-stub-dialog" ref={dialogRef} aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <ReferralStubDocument {...props} titleId={titleId} />

      <footer className="bhc-referral-stub-actions">
        <button type="button" onClick={onClose}>Close</button>
        <button type="button" className="bhc-referral-stub-print" onClick={() => window.print()}><Printer size={17} aria-hidden="true" /> Print</button>
      </footer>
    </dialog>,
    document.body,
  )
}
