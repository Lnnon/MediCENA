const steps = ['Referred', 'Seen', 'Accepted', 'Assigned', 'Arrived', 'Admitted', 'Completed']

function getCompletedStepIndex(referral) {
  const status = referral.status?.toLowerCase()
  const index = steps.findIndex((step) => step.toLowerCase() === status)
  if (index >= 0) return index
  return referral.assignedDoctor && referral.assignedDoctor !== 'Unassigned' ? 3 : 0
}

export default function ReferralProgress({ referral }) {
  const currentIndex = getCompletedStepIndex(referral)

  return (
    <div className="referral-steps" role="list" aria-label="Patient referral progress">
      {steps.map((step, index) => (
        <div
          className={index <= currentIndex ? 'complete' : ''}
          key={step}
          role="listitem"
          aria-current={index === currentIndex ? 'step' : undefined}
        >
          <span aria-hidden="true">{index + 1}</span>
          <small>{step}</small>
        </div>
      ))}
    </div>
  )
}
