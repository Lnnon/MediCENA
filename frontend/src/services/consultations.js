import api from '../api'

const mapConsultation = (consultation) => ({
  id: consultation.id,
  referralId: consultation.referral,
  doctorId: consultation.doctor,
  doctorName: consultation.doctor_name,
  doctorLicense: consultation.doctor_license,
  subjective: consultation.subjective || '',
  objective: consultation.objective || '',
  assessment: consultation.assessment || '',
  disposition: consultation.disposition || '',
  prescriptions: consultation.prescriptions || [],
  certificatePurpose: consultation.certificate_purpose || '',
  certificateRequestPurpose: consultation.certificate_request_purpose || '',
  certificateRecommendations: consultation.certificate_recommendations || '',
  certificateIssuedAt: consultation.certificate_issued_at,
  diagnosis: consultation.diagnosis,
  treatmentPlan: consultation.treatment_plan,
  consultedAt: consultation.consulted_at,
})

export const fetchConsultations = async () => {
  const response = await api.get('consultations/')
  return response.data.map(mapConsultation)
}

export const fetchConsultation = async (id) => {
  const response = await api.get(`consultations/${id}/`)
  return mapConsultation(response.data)
}

export const requestConsultationCertificate = async (id, purpose) => {
  const response = await api.post(`consultations/${id}/request-certificate/`, { purpose })
  return mapConsultation(response.data)
}

export const prepareConsultationCertificate = async (id, recommendations) => {
  const response = await api.post(`consultations/${id}/prepare-certificate/`, { recommendations })
  return mapConsultation(response.data)
}

const consultationPayload = (values) => ({
  referral: values.referralId,
  diagnosis: values.diagnosis,
  treatment_plan: values.treatmentPlan,
  subjective: values.subjective,
  objective: values.objective,
  assessment: values.assessment,
  disposition: values.disposition,
  prescriptions: values.prescriptions,
  certificate_purpose: values.certificatePurpose,
  certificate_recommendations: values.certificateRecommendations,
})

export const createConsultation = async (values) => {
  const response = await api.post('consultations/', consultationPayload(values))
  return mapConsultation(response.data)
}

export const updateConsultation = async (id, values) => {
  const response = await api.patch(`consultations/${id}/`, consultationPayload(values))
  return mapConsultation(response.data)
}

export const saveConsultationPrescriptions = async (id, prescriptions) => {
  const items = prescriptions.map(({ medicine_name, dosage, dose, frequency, duration, quantity }) => ({
    medicine_name: medicine_name.trim(), dosage: dosage.toLowerCase(),
    dose: dose.trim(), frequency: frequency.trim(), duration: duration.trim(), quantity: Number(quantity),
  }))
  const response = await api.patch(`consultations/${id}/`, { prescriptions: items })
  return mapConsultation(response.data)
}

export const fetchPrescriptions = async () => (await api.get('prescriptions/')).data
export const dispensePrescription = async (id, medicine) => (await api.post(`prescriptions/${id}/dispense/`, { medicine })).data
