export const referralSpecialties = ['Pedia', 'GP', 'Gastro', 'Surgery', 'ENT', 'Psych', 'OB/Gyne', 'Other']

// Existing referral-form presets; these organize choices without restricting
// which complaints staff can record for a specialty.
const chiefComplaintsBySpecialty = {
  Pedia: ['Fever', 'Cough and colds', 'Diarrhea or vomiting', 'Poor feeding', 'Difficulty breathing', 'Rashes', 'Seizure episode'],
  GP: ['Chest pain', 'Hypertension', 'Diabetes concern', 'Dizziness or weakness', 'Body malaise', 'Wound care', 'Follow-up consultation'],
  Gastro: ['Abdominal pain', 'Persistent vomiting', 'Persistent diarrhea', 'Blood in stool', 'Jaundice', 'Constipation', 'Acid reflux'],
  Surgery: ['Open wound', 'Suspected fracture', 'Abscess', 'Laceration', 'Acute abdominal pain', 'Burn injury', 'Mass for evaluation'],
  ENT: ['Ear pain', 'Hearing concern', 'Sore throat', 'Nasal bleeding', 'Difficulty swallowing', 'Dizziness or vertigo', 'Facial or neck swelling'],
  Psych: ['Anxiety symptoms', 'Depressive symptoms', 'Behavioral changes', 'Sleep disturbance', 'Self-harm risk', 'Substance use concern', 'Psychiatric follow-up'],
  'OB/Gyne': ['Prenatal check-up', 'Vaginal bleeding', 'Abdominal pain in pregnancy', 'Hypertension in pregnancy', 'Postpartum concern', 'Menstrual problem', 'Family planning concern'],
}

export function getChiefComplaintGroups(specialty, diseases = [], selected = []) {
  const related = chiefComplaintsBySpecialty[specialty] || []
  const seen = new Set(related.map((complaint) => complaint.trim().toLowerCase()))
  const other = []
  // Retain selected presets from the previous specialty so switching specialties
  // cannot silently remove a recorded complaint from the submitted form.
  for (const value of [...diseases.map((disease) => disease.disease_name), ...selected]) {
    const complaint = value?.trim()
    const key = complaint?.toLowerCase()
    if (!key || seen.has(key)) continue
    seen.add(key)
    other.push(complaint)
  }
  return { related, other }
}
