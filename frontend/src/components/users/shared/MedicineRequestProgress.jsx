import './MedicineRequestProgress.css'
import { patientReferralStage } from '../../../services/medicines'

const steps = [
  ['requested', 'Pending Approval'],
  ['approved', 'Approved'],
  ['dispatched', 'Dispatched'],
  ['released', 'Delivered'],
]

const patientSteps = [
  ['requested', 'Pending Acceptance'],
  ['approved', 'Accepted'],
  ['released', 'Completed'],
]

const seenStep = ['seen', 'Seen']
const referredStep = ['referred', 'Referred to CHO Pharmacy']
const unavailableStep = ['not_available', 'Not Available']
const pickupSteps = [
  ['available', 'Available'],
  ['ready_to_get', 'Ready to Get (optional)'],
  ['received', 'Received'],
]

export function PrescriptionRequestSteps({ request }) {
  const { rawStatus, pharmacyRequest } = request
  const startStep = rawStatus === 'walk_in' ? ['walk_in', 'Walk In'] : ['requested', 'Requested']
  const wasReferred = Boolean(pharmacyRequest) || rawStatus === 'referred'
  const closedStep = pharmacyRequest?.status === 'Cancelled' ? ['not_available', 'Cancelled'] : unavailableStep
  const nextSteps = rawStatus === 'not_available_at_bhc'
    ? [['not_available_at_bhc', 'Not Available at BHC'], referredStep]
    : rawStatus === 'not_available'
    ? (wasReferred ? [referredStep, closedStep] : [unavailableStep, referredStep])
    : pharmacyRequest?.dispensedMedicine ? [referredStep, ['received', 'Received at CHO Pharmacy']]
      : [...(wasReferred ? [referredStep] : []), ...pickupSteps]

  return <MedicineRequestSteps steps={[startStep, seenStep, ...nextSteps]} status={rawStatus} label="Prescription request progress" showReached={false} />
}

export default function MedicineRequestProgress({ request, status = request.rawStatus }) {
  if (status === 'declined') {
    if (request.patientRequestId && request.status === 'Cancelled') {
      return (
        <>
          <p className="medicine-request-closed">This referral was cancelled.</p>
          {request.declineNotes && <dl><div><dt>Pharmacist notes</dt><dd className="medicine-request-decline-notes">{request.declineNotes}</dd></div></dl>}
        </>
      )
    }
    if (!request.declineReason) return <p className="medicine-request-closed">This request was declined or cancelled.</p>

    return (
      <dl>
        <div><dt>{request.patientRequestId ? 'Reason' : 'Decline reason'}</dt><dd>{request.declineReason}</dd></div>
        {request.declineNotes && <div><dt>Pharmacist notes</dt><dd className="medicine-request-decline-notes">{request.declineNotes}</dd></div>}
      </dl>
    )
  }

  const isPatientReferral = Boolean(request.patientRequestId)
  const visibleSteps = request.manualReview ? [['requested', 'Pending Review'], ...patientSteps.slice(1)] : isPatientReferral ? patientSteps : steps
  const currentStatus = isPatientReferral ? patientReferralStage(status) : status
  return <MedicineRequestSteps steps={visibleSteps} status={currentStatus} />
}

function MedicineRequestSteps({ steps, status, label = 'Medicine request progress', showReached = true }) {
  const activeStep = steps.findIndex(([key]) => key === status)
  return (
    <ol className="medicine-request-steps" style={{ '--step-count': steps.length }} aria-label={label}>
      {steps.map(([key, stepLabel], index) => (
        <li key={key} data-reached={showReached && index <= activeStep} aria-current={index === activeStep ? 'step' : undefined}>
          <span className="medicine-request-step-number" aria-hidden="true">{index + 1}</span>
          <span>{stepLabel}</span>
        </li>
      ))}
    </ol>
  )
}
