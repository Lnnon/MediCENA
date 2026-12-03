// These are the stages recorded by the referral and doctor-assignment APIs.
export const patientReferralSteps = ['Referred', 'Seen', 'Assigned', 'Accepted', 'Completed']

export function patientReferralStatus(value) {
  const status = String(value ?? '').trim().toLowerCase()
  if (status === 'rejected') return 'declined'
  if (status === 'canceled') return 'cancelled'
  return status
}

export function isPastPatientReferral(referral) {
  return ['completed', 'cancelled', 'declined'].includes(patientReferralStatus(referral.status))
}

export function sortPatientReferrals(referrals) {
  return [...referrals].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0) || Number(b.id) - Number(a.id))
}

export function patientReferralStep(referral) {
  if (!referral) return -1
  const status = patientReferralStatus(referral.status)
  if (status === 'completed') return 4
  if (['cancelled', 'declined'].includes(status)) return -1
  if (['accepted', 'arrived', 'admitted'].includes(status)) return 3
  if (status === 'assigned' || referral.assignedDoctorId ||
    (referral.assignedDoctor && referral.assignedDoctor.toLowerCase() !== 'unassigned')) return 2
  return status === 'seen' ? 1 : 0
}

export function patientReferralStage(referral) {
  return patientReferralSteps[patientReferralStep(referral)] || patientReferralStatus(referral?.status)
}
