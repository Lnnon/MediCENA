import StatusBadge from '../shared/StatusBadge'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import VitalSignHistory from '../shared/VitalSignHistory'
import ClinicalDocumentDialog from '../shared/ClinicalDocumentDialog'
import DocCertificateRequestDialog from './DocCertificateRequestDialog'
import { useSuccessToast } from '../shared/appToast'
import DocPrescriptionDialog from './DocPrescriptionDialog'
import DocClinicalRecordDialog from './DocClinicalRecordDialog'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { CONSULTATION_DRAFT_STORAGE_PREFIX, getStoredUser } from '../../../services/authUser'
import { fetchConsultation } from '../../../services/consultations'
import { fetchReferral } from '../../../services/referrals'
import {
  AlertTriangle,
  ClipboardCheck,
  Eye,
  FileText,
  Save,
  Loader2,
  RotateCcw,
  Stethoscope,
  UserRound,
  X,
} from 'lucide-react'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import { reportDate } from '../../../services/csvExport'
import './DocConsultationLayout.css'
import './DocRecordLists.css'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'

const consultationCategories = [
  { value: 'pending', label: 'Pending', empty: 'Accepted referrals waiting for consultation will appear here.' },
  { value: 'on_process', label: 'On Process', empty: 'Consultations you have started will appear here.' },
  { value: 'completed', label: 'Completed', empty: 'Completed consultations and their documents will appear here.' },
]

const emptyFilters = { search: '', barangay: '', date: '' }

const emptyConsultationForm = {
  subjective: '',
  objective: '',
  assessment: '',
  diagnosis: '',
  plan: '',
  prescriptions: [],
  certificatePurpose: '',
  certificateRecommendations: '',
  disposition: 'Managed at CHO',
}

const getConsultationForm = (referral) => {
  const record = referral?.consultationRecord
  return record ? {
    ...emptyConsultationForm,
    ...record,
    plan: record.treatmentPlan || '',
    prescriptions: Array.isArray(record.prescriptions) ? record.prescriptions : [],
  } : { ...emptyConsultationForm, prescriptions: [] }
}

const getConsultationDraftKey = (referral) => {
  const user = getStoredUser()
  const userId = user?.id ?? user?.username
  const referralId = referral?.backendId ?? referral?.id
  return userId && referralId != null ? `${CONSULTATION_DRAFT_STORAGE_PREFIX}${userId}:${referralId}` : null
}

const readConsultationDraft = (referral) => {
  const key = getConsultationDraftKey(referral)
  if (!key) return null
  try {
    const raw = sessionStorage.getItem(key)
    const parsed = raw ? JSON.parse(raw) : null
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

const saveConsultationDraft = (referral, values) => {
  const key = getConsultationDraftKey(referral)
  if (!key) return false
  try {
    sessionStorage.setItem(key, JSON.stringify(values))
    return true
  } catch {
    return false
  }
}

const clearConsultationDraft = (referral) => {
  const key = getConsultationDraftKey(referral)
  if (!key) return
  try { sessionStorage.removeItem(key) } catch { /* Storage can be unavailable in restricted browser contexts. */ }
}

const getConsultationFormWithDraft = (referral) => {
  const base = getConsultationForm(referral)
  const draft = readConsultationDraft(referral)
  if (!draft) return base
  return {
    ...base,
    ...draft,
    prescriptions: Array.isArray(draft.prescriptions) ? draft.prescriptions : base.prescriptions,
  }
}

const requiredConsultationFields = [
  ['subjective', 'Subjective'],
  ['objective', 'Objective'],
  ['assessment', 'Assessment'],
  ['diagnosis', "Doctor's Diagnosis"],
  ['plan', 'Plan / Orders'],
  ['disposition', 'Outcome'],
]

const getMissingConsultationFields = (values) =>
  requiredConsultationFields.filter(([field]) => !String(values[field] || '').trim()).map(([, label]) => label)

const getConsultationStatus = (consultation, startedIds) => {
  if (consultation.status === 'completed') return 'completed'
  return startedIds?.has(consultation.id) || readConsultationDraft(consultation) ? 'on_process' : 'pending'
}

const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-PH', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
}) : 'Not recorded'

function DocConsultationPage({
  consultations = [], initialReferral = null, clearInitialReferral, certificateNotification, clearCertificateNotification,
  onCompleteConsultation, onSavePrescription, onPrepareCertificate, isLoading = false, errorMessage = '',
}) {
  const showSuccessToast = useSuccessToast()
  const [filters, setFilters] = useState(emptyFilters)
  const [tab, setTab] = useState(initialReferral && initialReferral.status !== 'completed' ? 'on_process' : 'pending')
  const [startedIds, setStartedIds] = useState(() => new Set(initialReferral ? [initialReferral.id] : []))
  const tabsId = useId()
  const tabs = useRef(null)
  const category = consultationCategories.find((item) => item.value === tab)
  const results = useRef(null)
  const barangayOptions = useMemo(() => [
    { value: '', label: 'All Barangays' },
    ...[...new Set(consultations.map((consultation) => consultation.barangay?.trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b))
      .map((barangay) => ({ value: barangay, label: barangay })),
  ], [consultations])
  const [viewedReferral, setViewedReferral] = useState(null)
  const [consultingPatient, setConsultingPatient] = useState(initialReferral)
  const [certificateRequest, setCertificateRequest] = useState(null)
  const [certificateNavigationError, setCertificateNavigationError] = useState('')
  useEffect(() => {
    if (initialReferral) {
      saveConsultationDraft(initialReferral, getConsultationFormWithDraft(initialReferral))
      clearInitialReferral(null)
    }
  }, [initialReferral, clearInitialReferral])
  const [formData, setFormData] = useState(() => getConsultationFormWithDraft(initialReferral))
  const formDataRef = useRef(formData)
  const [draftSaveFailed, setDraftSaveFailed] = useState(false)
  const [prescriptionPatient, setPrescriptionPatient] = useState(null)
  const [documentData, setDocumentData] = useState(null)
  const [savingPrescription, setSavingPrescription] = useState(false)
  const [prescriptionError, setPrescriptionError] = useState('')
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')

  const filteredConsultations = useMemo(() => {
    return consultations.filter((consultation) => {
      const searchText = filters.search.trim().toLowerCase()
      const consultationDate = consultation.consultationRecord?.consultedAt || consultation.date || ''
      return (
        [consultation.patient, consultation.code, consultation.barangay, consultation.specialty].some((value) => String(value || '').toLowerCase().includes(searchText)) &&
        getConsultationStatus(consultation, startedIds) === tab &&
        (!filters.barangay || consultation.barangay?.trim() === filters.barangay) &&
        (!filters.date || reportDate(consultationDate).slice(0, 10) === filters.date)
      )
    })
  }, [consultations, filters, tab, startedIds])

  const updateField = (field, value) => {
    const nextData = { ...formDataRef.current, [field]: value }
    formDataRef.current = nextData
    setFormData(nextData)
    setDraftSaveFailed(!saveConsultationDraft(consultingPatient, nextData))
  }

  const updateFilter = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
    if (results.current) results.current.scrollTop = 0
  }

  const resetFilters = () => {
    setFilters(emptyFilters)
    if (results.current) results.current.scrollTop = 0
  }

  const openConsultationForm = (consultation) => {
    setConsultingPatient(consultation)
    const nextData = getConsultationFormWithDraft(consultation)
    formDataRef.current = nextData
    setFormData(nextData)
    setDraftSaveFailed(!saveConsultationDraft(consultation, nextData))
    if (consultation.status !== 'completed') {
      setStartedIds((current) => new Set(current).add(consultation.id))
      setTab('on_process')
    }
    setSaveError('')
  }

  useEffect(() => {
    if (!certificateNotification) return
    let active = true
    const openCertificateRequest = async () => {
      let message = ''
      try {
        const referral = await fetchReferral(certificateNotification.referralId)
        if (!active) return
        const recordId = referral.consultationDetails?.[0]?.id
        if (referral.status !== 'completed' || !recordId) {
          message = 'This completed consultation is no longer available.'
        } else {
          const record = await fetchConsultation(recordId)
          if (!active) return
          if (record.certificateIssuedAt && record.certificatePurpose) {
            setDocumentData({ referral, consultation: record })
          } else if (record.certificateRequestPurpose) {
            setCertificateRequest({ ...referral, consultationRecord: record })
          } else {
            message = 'There is no pending medical certificate request for this referral.'
          }
        }
      } catch (error) {
        message = error.response?.status === 404
          ? 'This consultation is no longer available in your account.'
          : 'Unable to open the certificate request. Select the notification again to retry.'
      } finally {
        if (active) {
          setTab('completed')
          setFilters(emptyFilters)
          setCertificateNavigationError(message)
          clearCertificateNotification(null)
        }
      }
    }
    openCertificateRequest()
    return () => { active = false }
  }, [certificateNotification, clearCertificateNotification])

  const prepareCertificate = async (recommendations) => {
    const consultation = await onPrepareCertificate(certificateRequest, recommendations)
    setDocumentData({ referral: certificateRequest, consultation })
    setCertificateRequest(null)
    showSuccessToast('The medical certificate is ready.')
  }

  const closeConsultationForm = () => {
    if (saving) return
    saveConsultationDraft(consultingPatient, formDataRef.current)
    setConsultingPatient(null)
  }

  const consultationStatus = (consultation) => getConsultationStatus(consultation, startedIds)
  const consultationStatusLabel = (consultation) => consultationCategories.find((item) => item.value === consultationStatus(consultation)).label

  const changeTab = (value) => {
    setTab(value)
    if (results.current) results.current.scrollTop = 0
  }
  const navigateTabs = (event) => {
    const index = consultationCategories.findIndex((item) => item.value === tab)
    const next = event.key === 'Home' ? 0 : event.key === 'End' ? consultationCategories.length - 1
      : event.key === 'ArrowRight' ? (index + 1) % consultationCategories.length
        : event.key === 'ArrowLeft' ? (index + consultationCategories.length - 1) % consultationCategories.length : null
    if (next === null) return
    event.preventDefault()
    changeTab(consultationCategories[next].value)
    tabs.current?.querySelectorAll('[role="tab"]')[next]?.focus()
  }

  const openPrescription = (referral) => {
    setPrescriptionError('')
    setDocumentData({ referral, consultation: referral.consultationRecord, prescriptionSheet: true })
  }

  const savePrescription = async (referral, prescriptions, afterSave) => {
    setSavingPrescription(true)
    setPrescriptionError('')
    try {
      const saved = await onSavePrescription(referral, prescriptions)
      afterSave?.()
      openPrescription(saved)
      showSuccessToast('Prescription saved and sent to Pharmacy.')
    } catch (error) {
      setPrescriptionError(getApiErrorMessage(error, 'The prescription could not be saved to the pharmacy. Please retry.'))
    } finally { setSavingPrescription(false) }
  }

  const previewPrescription = (referral, prescriptions, afterSave) => {
    setPrescriptionPatient(null)
    if (!prescriptions) { openPrescription(referral); return }
    const preview = { ...referral, consultationRecord: { ...referral.consultationRecord, prescriptions } }
    setDocumentData({
      referral: preview, consultation: preview.consultationRecord, prescriptionSheet: true,
      sourceReferral: referral, pendingPrescriptions: prescriptions, afterSave,
    })
    savePrescription(referral, prescriptions, afterSave)
  }

  const handleComplete = async (event) => {
    event.preventDefault()
    if (!consultingPatient || saving) return
    const missingFields = getMissingConsultationFields(formData)
    if (missingFields.length) {
      setSaveError(`Complete all required fields before finishing: ${missingFields.join(', ')}.`)
      return
    }
    setSaveError('')
    setSaving(true)
    try {
      const saved = await onCompleteConsultation(consultingPatient, { ...formData, prescriptions: undefined })
      clearConsultationDraft(consultingPatient)
      setTab('completed')
      setConsultingPatient(null)
      if (!(consultingPatient.consultationRecord?.certificateRequestPurpose && saved?.consultationRecord?.certificateIssuedAt)) {
        setPrescriptionPatient(saved)
      }
      showSuccessToast('Consultation saved.')
    }
    catch (error) { setSaveError(getApiErrorMessage(error, 'Unable to save consultation. Your entered details are retained; please retry.')) }
    finally { setSaving(false) }
  }

  return (
    <>
      <section className="doc-record-list-page" aria-label="Doctor consultations">
        <div className="doc-page-heading"><div><span>Consultation</span><h1>Consultation List</h1><p>Start pending cases, resume consultations, and review completed records.</p></div></div>
        {certificateNotification ? <p role="status">Opening medical certificate request…</p>
          : certificateNavigationError && <p className="patient-alert" role="alert">{certificateNavigationError}</p>}

        <div ref={tabs} className="doc-referral-tabs doc-consultation-tabs" role="tablist" aria-label="Consultation stages" onKeyDown={navigateTabs}>
          {consultationCategories.map((item) => <button key={item.value} id={tabsId + '-' + item.value} role="tab" type="button"
            aria-selected={tab === item.value} aria-controls={tabsId + '-panel'} tabIndex={tab === item.value ? 0 : -1}
            onClick={() => changeTab(item.value)}>{item.label}<span>{consultations.filter((consultation) => consultationStatus(consultation) === item.value).length}</span></button>)}
        </div>

        <BHCFilterToolbar placeholder="Search patient, barangay, or referral…" searchLabel="Search consultations"
          value={filters.search} onSearch={(value) => updateFilter('search', value)} active={Boolean(filters.barangay || filters.date)}>
          <label>Barangay
            <SearchableReferralSelect name="consultationBarangayFilter" label="Barangay" placeholder="Search barangays…"
              value={filters.barangay} items={barangayOptions} onValueChange={(value) => updateFilter('barangay', value)} />
          </label>
          <label>Consultation Date<input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} /></label>
          <button type="button" onClick={resetFilters}><RotateCcw size={15} aria-hidden="true" />Reset Filters</button>
        </BHCFilterToolbar>

        <div ref={results} id={tabsId + '-panel'} className="doc-record-list-scroll" role="tabpanel" aria-labelledby={tabsId + '-' + tab} tabIndex={0} aria-busy={isLoading}>
          {isLoading ? <div className="doc-record-empty" role="status"><Loader2 className="cho-map-spin" size={24} aria-hidden="true" /><p>Loading consultations…</p></div>
            : errorMessage ? <div className="patient-alert" role="alert"><AlertTriangle size={18} aria-hidden="true" />{errorMessage}</div>
              : filteredConsultations.length ? (
                <div className="doc-record-table doc-consultation-record-table" role="table" aria-label={category.label + ' consultations'}>
                  <BHCListHeader columns={['Patient', 'Consultation Details', 'Date', 'Status', 'Actions']} />
                  {filteredConsultations.map((consultation) => {
                    const stage = consultationStatus(consultation)
                    const date = consultation.consultationRecord?.consultedAt || consultation.date
                    return <article className="doc-record-row doc-consultation-record-row" key={consultation.id} role="row">
                      <div className="doc-record-identity" role="cell"><span className="doc-record-avatar" aria-hidden="true"><UserRound size={20} /></span><div>
                        <h3>{consultation.patient}</h3><p>{typeof consultation.age === 'number' ? consultation.age + ' years old' : consultation.age} · {consultation.sex}</p>
                        <small className="doc-consultation-ref">{consultation.code}{consultation.isWalkIn ? ' · Walk-in' : ''}</small>
                      </div></div>
                      <div className="doc-record-cell doc-record-details" role="cell"><span className="doc-record-mobile-label">Consultation Details</span>
                        <strong>{consultation.specialty || 'For assessment'}</strong><small>{consultation.barangay || 'Barangay not recorded'}</small>
                        {consultation.consultationRecord?.certificateRequestPurpose && <small>Medical certificate requested</small>}
                      </div>
                      <div className="doc-record-cell doc-record-date" role="cell"><span className="doc-record-mobile-label">Date</span>
                        <time dateTime={date || undefined}>{formatDate(date)}</time><small>{stage === 'completed' ? 'Consulted' : consultation.isWalkIn ? 'Checked in' : 'Referred'}</small>
                      </div>
                      <div className="doc-record-cell doc-record-status" role="cell"><span className="doc-record-mobile-label">Status</span>
                        <StatusBadge status={stage === 'on_process' ? 'in progress' : stage}>{consultationCategories.find((item) => item.value === stage).label}</StatusBadge>
                      </div>
                      <div className="doc-record-actions" role="cell">
                        <button type="button" className="doc-record-button" aria-label={'View details for ' + consultation.patient} aria-haspopup="dialog" onClick={() => setViewedReferral(consultation)}><Eye size={14} aria-hidden="true" />View</button>
                        <button type="button" className="doc-record-button doc-record-button-accept" aria-label={(stage === 'completed' ? 'Edit consultation for ' : stage === 'on_process' ? 'Resume consultation for ' : 'Start consultation for ') + consultation.patient}
                          onClick={() => openConsultationForm(consultation)}><Stethoscope size={14} aria-hidden="true" />{stage === 'completed' ? 'Edit' : stage === 'on_process' ? 'Resume' : 'Consult'}</button>
                        {stage === 'completed' && consultation.consultationRecord?.certificateRequestPurpose && (
                          <button type="button" className="doc-record-button" onClick={() => setCertificateRequest(consultation)}>
                            <FileText size={14} aria-hidden="true" />Review Request
                          </button>
                        )}
                        {consultation.consultationRecord?.certificatePurpose && <button type="button" className="doc-record-button" onClick={() => setDocumentData({ referral: consultation, consultation: consultation.consultationRecord })}><FileText size={14} aria-hidden="true" />Certificate</button>}
                      </div>
                    </article>
                  })}
                </div>
              ) : <div className="doc-record-empty" role="status"><ClipboardCheck size={25} aria-hidden="true" /><h2>No {category.label.toLowerCase()} consultations found</h2>
                <p>{filters.search || filters.barangay || filters.date ? 'Try another search or reset your filters.' : category.empty}</p>
                {(filters.search || filters.barangay || filters.date) && <button className="doc-record-button" type="button" onClick={resetFilters}>Clear Filters</button>}
              </div>}
        </div>
      </section>

      {certificateRequest && <DocCertificateRequestDialog
        referral={certificateRequest}
        consultationDate={formatDate(certificateRequest.consultationRecord.consultedAt)}
        onPrepare={prepareCertificate}
        onViewConsultation={() => setViewedReferral(certificateRequest)}
        onClose={() => setCertificateRequest(null)} />}

      {viewedReferral && <DocClinicalRecordDialog
        referral={consultations.find((item) => item.id === viewedReferral.id) || viewedReferral}
        statusLabel={consultationStatusLabel(consultations.find((item) => item.id === viewedReferral.id) || viewedReferral)}
        onClose={() => setViewedReferral(null)} onPrescription={openPrescription}
        onCertificate={(referral) => setDocumentData({ referral, consultation: referral.consultationRecord })} />}

      {consultingPatient && (
        <div className="patient-modal-backdrop" role="presentation">
          <article className="mc-modal mc-modal-workflow patient-modal doc-consultation-modal" role="dialog" aria-modal="true" aria-labelledby="doctor-consultation-title">
            <header className="mc-modal-header">
              <h2 id="doctor-consultation-title">Consultation Form</h2>
              <button className="mc-modal-close" type="button" aria-label="Close consultation form" onClick={closeConsultationForm}><X size={18} /></button>
            </header>

            <form id="doctor-consultation-form" onSubmit={handleComplete} className="mc-modal-form mc-modal-scroll mc-modal-workflow-grid">
              <div className="mc-modal-workflow-full doc-consultation-summary">
                <div>
                  <span>Consulting Patient</span>
                  <h2>{consultingPatient.patient}</h2>
                  <p>{consultingPatient.age} years old from {consultingPatient.barangay}</p>
                  <p className="doc-consultation-autosave-note" role="status">
                    {draftSaveFailed ? 'Draft could not be saved in this browser tab.' : 'Answers save automatically in this browser tab.'}
                  </p>
                </div>
                <strong>{consultingPatient.code}</strong>
              </div>

              <div className="mc-modal-workflow-column doc-consultation-context">
                <article className="mc-modal-panel doc-consultation-panel">
                  <div className="mc-modal-panel-heading doc-panel-heading">
                    <h2>{consultingPatient.isWalkIn ? 'Walk-in Visit Details' : 'Referral Details'}</h2>
                    <FileText size={18} aria-hidden="true" />
                  </div>
                  <dl className="doc-consultation-details">
                    <div>
                      <dt>{consultingPatient.isWalkIn ? 'Visit Source' : 'Referred From'}</dt>
                      <dd>{consultingPatient.referredFrom}</dd>
                    </div>
                    <div>
                      <dt>Specialty</dt>
                      <dd>{consultingPatient.specialty}</dd>
                    </div>
                    <div>
                      <dt>Chief Complaint</dt>
                      <dd>{consultingPatient.chiefComplaint || 'For assessment'}</dd>
                    </div>
                    <div>
                      <dt>Status</dt>
                      <dd><StatusBadge status={consultationStatusLabel(consultingPatient)} /></dd>
                    </div>
                  </dl>
                  <div className="doc-consultation-history">
                    {!consultingPatient.isWalkIn && <><h3>BHC Medical History</h3><p>{consultingPatient.medicalHistory || 'Not recorded'}</p></>}
                    <p>PhilHealth: <strong>{consultingPatient.philhealthStatus || 'None'}</strong> · {consultingPatient.philhealthId || 'ID not provided'}</p>
                  </div>
                </article>

                <article className="mc-modal-panel doc-consultation-panel">
                  <div className="mc-modal-panel-heading doc-panel-heading">
                    <h2>{consultingPatient.isWalkIn ? 'OPD Vital Signs' : 'Referral Vitals'}</h2>
                    <Stethoscope size={18} aria-hidden="true" />
                  </div>
                  <VitalSignHistory referral={consultingPatient} />
                </article>
              </div>

              <div className="mc-modal-workflow-column doc-consultation-entry">
                <article className="mc-modal-panel doc-consultation-panel">
                  <div className="mc-modal-panel-heading doc-panel-heading">
                    <h2>Consultation Record</h2>
                    <ClipboardCheck size={18} aria-hidden="true" />
                  </div>
                  <div className="doc-consultation-form">
                    <label>
                      <span>Subjective — patient statements *</span>
                      <textarea required rows="4" placeholder="What the patient says: complaints, symptoms, duration, and history" value={formData.subjective} onChange={(event) => updateField('subjective', event.target.value)} />
                    </label>
                    <label>
                      <span>Objective — observed signs in the patient *</span>
                      <textarea required rows="4" placeholder="Observed signs, examination findings, and measurements" value={formData.objective} onChange={(event) => updateField('objective', event.target.value)} />
                    </label>
                    <label>
                      <span>Assessment — signs and symptoms *</span>
                      <textarea required rows="4" placeholder="Assess the patient's signs and symptoms" value={formData.assessment} onChange={(event) => updateField('assessment', event.target.value)} />
                    </label>
                    <label>
                      <span>Doctor's Diagnosis *</span>
                      <textarea required rows="4" placeholder="Diagnosis based on the assessment" value={formData.diagnosis} onChange={(event) => updateField('diagnosis', event.target.value)} />
                    </label>
                    <label className="doc-consultation-wide">
                      <span>Plan / Orders *</span>
                      <textarea required rows="4" placeholder="Labs, imaging, referral instructions, follow-up plan" value={formData.plan} onChange={(event) => updateField('plan', event.target.value)} />
                    </label>
                  </div>
                </article>

                <article className="mc-modal-panel doc-consultation-panel">
                  <div className="mc-modal-panel-heading doc-panel-heading">
                    <h2>Outcome</h2>
                    <Save size={18} aria-hidden="true" />
                  </div>
                  <div className="doc-disposition-options">
                    {['Managed at CHO', 'For follow-up', 'Refer to higher facility'].map((option) => (
                      <label key={option}>
                        <input
                          name="disposition"
                          type="radio"
                          required
                          checked={formData.disposition === option}
                          onChange={() => updateField('disposition', option)}
                        />
                        {option}
                      </label>
                    ))}
                  </div>
                </article>
                <details className="mc-modal-panel doc-consultation-panel doc-consultation-certificate"
                  open={Boolean(consultingPatient.consultationRecord?.certificatePurpose || consultingPatient.consultationRecord?.certificateRequestPurpose)}>
                  <summary>
                    Medical Certificate <small>Optional</small>
                  </summary>
                  {consultingPatient.consultationRecord?.certificateRequestPurpose ? (
                    <div className="doc-certificate-request">
                      <p>Patient requested a certificate for <strong>{consultingPatient.consultationRecord.certificateRequestPurpose}</strong>.</p>
                      <button type="button" className="mc-modal-button mc-modal-secondary"
                        onClick={() => updateField('certificatePurpose', consultingPatient.consultationRecord.certificateRequestPurpose)}>
                        Use Requested Purpose
                      </button>
                    </div>
                  ) : <p>Enter a purpose to make the certificate available in the Consultation List.</p>}
                  <div className="doc-consultation-form">
                    <label>
                      <span>Certificate purpose</span>
                      <input maxLength={255} placeholder="e.g. School or employment" value={formData.certificatePurpose} onChange={(event) => updateField('certificatePurpose', event.target.value)} />
                    </label>
                    <label>
                      <span>Recommendations / rest period</span>
                      <textarea rows="3" value={formData.certificateRecommendations} onChange={(event) => updateField('certificateRecommendations', event.target.value)} />
                    </label>
                  </div>
                </details>
              </div>
            </form>
            <footer className="mc-modal-actions">
              {saveError && <p role="alert">{saveError}</p>}
              <button className="mc-modal-button mc-modal-secondary" type="button" onClick={closeConsultationForm}>Cancel</button>
              <button className="mc-modal-button mc-modal-primary" type="submit" form="doctor-consultation-form" disabled={saving}>{saving ? 'Saving…' : consultingPatient.consultationRecord ? 'Save consultation changes' : 'Complete Consultation'}</button>
            </footer>
          </article>
        </div>
      )}
      {prescriptionPatient && <DocPrescriptionDialog referral={prescriptionPatient}
        onClose={() => setPrescriptionPatient(null)} onNext={previewPrescription} />}
      {documentData && <ClinicalDocumentDialog {...documentData} onClose={() => setDocumentData(null)}
        isSaving={savingPrescription} saveError={documentData.prescriptionSheet ? prescriptionError : ''} pending={Boolean(documentData.pendingPrescriptions)}
        onRetrySave={documentData.pendingPrescriptions
          ? () => savePrescription(documentData.sourceReferral, documentData.pendingPrescriptions, documentData.afterSave) : undefined}
        onBack={documentData.prescriptionSheet && !documentData.consultation.prescriptions.some((item) => item.dispensed_at)
          ? () => { setDocumentData(null); setPrescriptionPatient(documentData.sourceReferral || documentData.referral) } : undefined} />}
    </>
  )
}

export default DocConsultationPage
