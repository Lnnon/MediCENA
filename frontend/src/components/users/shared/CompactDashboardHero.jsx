import { ArrowRight, ClipboardList, Pill } from 'lucide-react'

const content = {
  patient: { place: 'Your health center', title: 'How can we help?', description: 'Request medicine or check an update from your health center.', page: 'medicineRequest', action: 'Request medicine', secondary: 'currentReferral', secondaryLabel: 'Check referrals', icon: Pill },
  bhc: { place: 'Barangay Health Center', title: 'Review patient requests', description: 'Open the prescription and check stock before choosing a next step.', page: 'medicineDistribution', action: 'Open patient medicine', secondary: 'patients', secondaryLabel: 'Patient list', icon: Pill },
  pharmacist: { place: 'CHO Pharmacy', title: 'Review pharmacy referrals', description: 'Match the requested medicine, form, and strength with pharmacy stock.', page: 'patientMedicineRequests', action: 'Open patient requests', secondary: 'inventory', secondaryLabel: 'Check stock', icon: Pill },
  opd: { place: 'Outpatient Department', title: 'Manage incoming referrals', description: 'Open a referral to review the reason and assign a doctor.', page: 'incoming', action: 'Open referrals', secondary: 'referrals', secondaryLabel: 'Doctor assignments', icon: ClipboardList },
  doctor: { place: 'Outpatient Department', title: 'Review your consultations', description: 'Open the next referral to check the patient’s visit details.', page: 'referrals', action: 'Open consultations', secondary: 'patients', secondaryLabel: 'Patient list', icon: ClipboardList },
  cho: { place: 'City Health Office', title: 'Monitor health services', description: 'Check referrals and medicine requests across health centers.', page: 'incoming', action: 'Open referral monitoring', secondary: 'analytics', secondaryLabel: 'View analytics', icon: ClipboardList },
}

export default function CompactDashboardHero({ role, onNavigate }) {
  const item = content[role]
  const Icon = item.icon
  return <section className="compact-dashboard-hero" aria-label="Quick actions">
    <div className="compact-hero-copy"><span>{item.place}</span><h1>{item.title}</h1><p>{item.description}</p></div>
    <div className="compact-hero-actions">
      <button className="compact-primary-action" type="button" onClick={() => onNavigate(item.page)}><Icon size={19} aria-hidden="true" />{item.action}<ArrowRight size={17} aria-hidden="true" /></button>
      <button className="compact-secondary-action" type="button" onClick={() => onNavigate(item.secondary)}>{item.secondaryLabel}<ArrowRight size={17} aria-hidden="true" /></button>
    </div>
  </section>
}
