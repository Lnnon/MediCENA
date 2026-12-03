import BHCPatientDetailsDialog from './BHCPatientDetailsDialog'
import BHCFilterToolbar from './BHCFilterToolbar'
import BHCListHeader from './BHCListHeader'
import PatientIdScanner from './PatientIdScanner'
import PatientListCard from '../shared/PatientListCard'
import PatientAccountCreatedDialog from '../shared/PatientAccountCreatedDialog'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'
import { RecordedDateTimeInput } from '../shared/VitalSignHistory'
import PatientMembershipFields, { PatientMembershipProvider, DependentInformationFields } from '../shared/PatientMembershipFields'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Check, Edit, Pill, Send, UserPlus, X } from 'lucide-react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { fetchDiseases, fetchPuroks } from '../../../services/gis'
import { createPatientMedicineRequest } from '../../../services/medicines'
import { createPatient, fetchPatients, getBirthDateFromForm, getPatientAccountCode, getPatientAge, updatePatient } from '../../../services/patients'
import { createReferral, fetchReferrals } from '../../../services/referrals'
import { getChiefComplaintGroups, referralSpecialties } from '../../../services/referralSpecialties'
import { fetchCurrentStaffProfile } from '../../../services/users'
import './BHCPatientListLayout.css'
import './BHCReferralForm.css'

const birthMonthOptions = [
  ['01', 'January'],
  ['02', 'February'],
  ['03', 'March'],
  ['04', 'April'],
  ['05', 'May'],
  ['06', 'June'],
  ['07', 'July'],
  ['08', 'August'],
  ['09', 'September'],
  ['10', 'October'],
  ['11', 'November'],
  ['12', 'December'],
]

const getBirthDatePart = (dateValue, partIndex) => dateValue?.split('-')?.[partIndex] || ''

function BHCPatientList({
  onReferralSubmit,
  onPatientSaved,
  onPatientUpdated,
  onMedicineRequestCreated,
  currentUserName = 'BHC Staff',
}) {
  const [referrals, setReferrals] = useState([])
  const [referralError, setReferralError] = useState('')
  const [referralsLoaded, setReferralsLoaded] = useState(false)
  const [patientTab, setPatientTab] = useState('all')
  const [selectedPatientId, setSelectedPatientId] = useState(null)
  const patientCards = useRef(null)
  const [showAddPatient, setShowAddPatient] = useState(false)
  const [registrationStep, setRegistrationStep] = useState(1)
  const [registrationAge, setRegistrationAge] = useState(null)
  const [registrationAddress, setRegistrationAddress] = useState(null)
  const [addressAttempt, setAddressAttempt] = useState(0)
  const [registrationSaving, setRegistrationSaving] = useState(false)
  const [registrationSaveError, setRegistrationSaveError] = useState('')
  const registrationForm = useRef(null)
  const updateRegistrationAge = (form) => {
    const birthDate = getBirthDateFromForm(new FormData(form))
    const age = getPatientAge(birthDate)
    form.elements.birthDay.setCustomValidity(birthDate && age === null ? 'Enter a valid birth date on or before today.' : '')
    setRegistrationAge(age)
  }
  const nextRegistrationStep = (form) => {
    if (!registrationAddress?.barangay) return
    updateRegistrationAge(form)
    const fields = [...form.querySelectorAll('[data-registration-step="1"] input, [data-registration-step="1"] select')]
    if (fields.every((field) => field.reportValidity())) setRegistrationStep(2)
  }
  const [patientForReferral, setPatientForReferral] = useState(null)
  const [referralStep, setReferralStep] = useState(1)
  const [hasOtherComplaint, setHasOtherComplaint] = useState(false)
  const [selectedChiefComplaints, setSelectedChiefComplaints] = useState([])
  const referralForm = useRef(null)
  useEffect(() => {
    const form = referralForm.current
    if (!form) return
    form.scrollTop = 0
    form.querySelector('.bhc-referral-step:not([hidden]) h3')?.focus({ preventScroll: true })
  }, [patientForReferral, referralStep])
  const [referralSubmitError, setReferralSubmitError] = useState('')
  const [submittingReferral, setSubmittingReferral] = useState(false)
  const [patientForEdit, setPatientForEdit] = useState(null)
  const [patients, setPatients] = useState([])
  const [patientAccount, setPatientAccount] = useState(null)
  const [startingDistributionFor, setStartingDistributionFor] = useState(null)
  const [distributionError, setDistributionError] = useState('')
  const [filters, setFilters] = useState({ gender: '', barangay: '' })
  const [searchKeyword, setSearchKeyword] = useState('')
  const [isLoadingPatients, setIsLoadingPatients] = useState(true)
  const [patientError, setPatientError] = useState('')
  const [selectedSpecialty, setSelectedSpecialty] = useState('Pedia')
  const pediaAvailable = !(getPatientAge(patientForReferral?.dateOfBirth) > 18)
  const [diseases, setDiseases] = useState([])

  useEffect(() => {
    if (!showAddPatient) return undefined
    let active = true
    const loadRegistrationAddress = async () => {
      let barangay = ''
      try {
        const profile = await fetchCurrentStaffProfile()
        if (!active) return
        barangay = profile.barangay_designation?.trim() ||
          profile.facility_detail?.name?.replace(/\s+(?:Barangay Health Center|BHC)$/i, '').trim() || ''
        if (!barangay) {
          setRegistrationAddress({ barangay, puroks: [], error: 'This BHC account needs an assigned barangay.' })
          return
        }
        setRegistrationAddress({ barangay, puroks: null, error: '' })
        const items = await fetchPuroks(barangay)
        if (active) setRegistrationAddress({ barangay, puroks: items, error: '' })
      } catch {
        if (active) setRegistrationAddress({
          barangay, puroks: [], error: barangay ? 'Unable to load puroks.' : 'Unable to load the assigned barangay.',
        })
      }
    }
    void loadRegistrationAddress()
    return () => { active = false }
  }, [showAddPatient, addressAttempt])

  useEffect(() => {
    let isMounted = true

    const loadPatients = async () => {
      try {
        const backendPatients = await fetchPatients()
        if (isMounted) {
          setPatients(backendPatients)
          setPatientError('')
        }
      } catch {
        if (isMounted) {
          setPatientError('Unable to load patients from the backend.')
        }
      } finally {
        if (isMounted) {
          setIsLoadingPatients(false)
        }
      }
    }

    loadPatients()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    let isMounted = true

    const loadDiseases = async () => {
      try {
        const backendDiseases = await fetchDiseases()
        if (isMounted) {
          setDiseases(backendDiseases)
        }
      } catch {
        if (isMounted) {
          setDiseases([])
        }
      }
    }

    loadDiseases()

    return () => {
      isMounted = false
    }
  }, [])

  const latestReferrals = useMemo(() => {
    const records = new Map()
    for (const referral of [...referrals].sort((a, b) => new Date(b.date) - new Date(a.date))) {
      if (!records.has(referral.patientId)) records.set(referral.patientId, referral)
    }
    return records
  }, [referrals])
  const filteredPatients = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase()

    return patients.filter((patient) =>
      (patientTab === 'all' || !referralsLoaded || (patientTab === 'current' ? latestReferrals.has(patient.id) : !latestReferrals.has(patient.id))) &&
      (!filters.gender || patient.gender === filters.gender) && (!filters.barangay || patient.barangay === filters.barangay) &&
      [patient.name, patient.contactNumber, patient.barangay, patient.municipality, getPatientAccountCode(patient)]
        .some((value) => value.toLowerCase().includes(keyword)),
    )
  }, [patients, searchKeyword, filters, patientTab, latestReferrals, referralsLoaded])

  useEffect(() => {
    let active = true
    const load = async () => {
      try { const records = await fetchReferrals(); if (active) { setReferrals(records); setReferralsLoaded(true); setReferralError('') } }
      catch { if (active) setReferralError('Unable to load referral details. Patient records remain available.') }
    }
    load()
    const timer = window.setInterval(load, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  const selectedPatient = filteredPatients.find((patient) => patient.id === selectedPatientId)

  useEffect(() => {
    if (patientCards.current) patientCards.current.scrollTop = 0
  }, [patientTab, searchKeyword, filters])

  const chiefComplaintGroups = useMemo(() => getChiefComplaintGroups(selectedSpecialty, diseases, selectedChiefComplaints),
    [diseases, selectedSpecialty, selectedChiefComplaints])
  const selectedComplaintKeys = new Set(selectedChiefComplaints.map((complaint) => complaint.trim().toLowerCase()))
  const toggleChiefComplaint = (complaint, checked) => {
    setSelectedChiefComplaints((current) => {
      const remaining = current.filter((value) => value.trim().toLowerCase() !== complaint.trim().toLowerCase())
      return checked ? [...remaining, complaint] : remaining
    })
    setReferralSubmitError('')
  }

  const handleAddPatient = async (event) => {
    event.preventDefault()
    if (registrationSaving) return

    const formData = new FormData(event.currentTarget)
    setRegistrationSaving(true)
    setRegistrationSaveError('')
    try {
      const createdPatient = await createPatient(formData)
      setPatients((currentPatients) => {
        const withoutDuplicate = currentPatients.filter((patient) => patient.id !== createdPatient.id)
        return [createdPatient, ...withoutDuplicate]
      })
      setPatientAccount(createdPatient)
      onPatientSaved?.(createdPatient)
      setShowAddPatient(false)
      setPatientError('')
    } catch (error) {
      setRegistrationSaveError(getApiErrorMessage(error, 'Unable to save the patient. Please try again.'))
    } finally {
      setRegistrationSaving(false)
    }
  }

  const handleSubmitReferral = async (event) => {
    event.preventDefault()
    if (submittingReferral) return
    const form = event.currentTarget
    if (referralStep === 1) {
      const fields = form.querySelectorAll('.bhc-referral-step:not([hidden]) :is(input, textarea, select)')
      if (![...fields].every((field) => field.reportValidity())) return
    }
    const formData = new FormData(form)
    const otherComplaint = hasOtherComplaint ? formData.get('otherComplaint')?.trim() : ''
    if (hasOtherComplaint && !otherComplaint) {
      setReferralSubmitError('Enter the other complaint before continuing.')
      return
    }
    const chiefComplaints = [...formData.getAll('chiefComplaint'), otherComplaint].filter(Boolean)
    if (!chiefComplaints.length) { setReferralSubmitError('Select at least one chief complaint or enter another complaint.'); return }
    if (referralStep === 1) {
      setReferralSubmitError('')
      setReferralStep(2)
      return
    }

    const chiefComplaint = chiefComplaints.join('; ')
    const referral = {
      patient: patientForReferral,
      destination: formData.get('destination') || 'Lucena City Health Office',
      specialty: formData.get('specialty') || (pediaAvailable ? 'Pedia' : 'GP'),
      chiefComplaint,
      chiefComplaints,
      medicalHistory: formData.get('medicalHistory') || '',
      bhcRecordedAt: new Date().toISOString(),
      referredBy: currentUserName,
      notes: formData.get('reasonForReferral') || chiefComplaint || 'No additional notes',
      bp: formData.get('bp'),
      temperature: formData.get('temperature'),
      o2sat: formData.get('o2sat'),
      weight: formData.get('weight'),
      height: formData.get('height'),
      respirationRate: formData.get('respirationRate'),
      cardiacRate: formData.get('cardiacRate'),
      ekonsultEncounter: formData.get('ekonsultEncounter') || 'No',
      visitNumber: formData.get('visitNumber') || 'Not indicated',
      profiledAtBhs: formData.get('profiledAtBhs') || 'No',
      otherDiagnosis: '',
      callTakenBy: formData.get('callTakenBy') || '',
      date: new Date().toISOString(),
      status: 'Referred',
    }

    setSubmittingReferral(true)
    setReferralSubmitError('')
    try {
      const createdReferral = await createReferral(referral)
      onReferralSubmit({
        ...referral,
        ...createdReferral,
        localPatient: referral.patient,
        backendId: createdReferral.id,
        referredBy: createdReferral.referredBy || currentUserName,
      })
      setPatientForReferral(null)
      setPatientError('')
    } catch (error) {
      setReferralSubmitError(getApiErrorMessage(error, 'Unable to submit this referral. Please try again.'))
    } finally {
      setSubmittingReferral(false)
    }
  }

  const handleUpdatePatient = async (event) => {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)

    try {
      const updatedPatient = await updatePatient(patientForEdit.id, formData)
      setPatients((currentPatients) =>
        currentPatients.map((patient) => (patient.id === updatedPatient.id ? updatedPatient : patient)),
      )
      onPatientUpdated?.(updatedPatient)
      setPatientForEdit(null)
      setPatientError('')
    } catch {
      setPatientError('Unable to update patient record.')
    }
  }

  const handleWalkInDistribution = async (patient) => {
    if (startingDistributionFor !== null) return
    setStartingDistributionFor(patient.id)
    setDistributionError('')
    try {
      const createdRequest = await createPatientMedicineRequest({
        patientId: patient.id,
        notes: `Walk-in medicine request encoded by ${currentUserName}.`,
      })
      onMedicineRequestCreated?.(createdRequest)
    } catch (error) {
      setDistributionError(getApiErrorMessage(error, 'Unable to create walk-in medicine request.'))
    } finally {
      setStartingDistributionFor(null)
    }
  }

  const selectedReferral = selectedPatient ? latestReferrals.get(selectedPatient.id) : null

  return (
    <div className="bhc-patient-list-styled">
      <section className="bhc-patient-page bhc-patient-split">
        <article className="bhc-patient-list-panel">
          <header className="bhc-page-heading track-chart-heading bhc-list-topbar">
            <div>
              <span>Patients</span>
              <h1>Patient List</h1>
              <p>View patient records and manage referrals.</p>
            </div>
            <button className="add-patient-button" type="button" onClick={() => {
              setRegistrationStep(1)
              setRegistrationAge(null)
              setRegistrationAddress(null)
              setRegistrationSaveError('')
              setShowAddPatient(true)
            }}>
              <UserPlus size={14} />Add Patient
            </button>
          </header>
          <div className="bhc-list-tabs" aria-label="BHC patient categories">
            {[['all', 'All Patients'], ['current', 'Current'], ['new', 'New']].map(([key, label]) => (
              <button type="button" key={key} aria-pressed={patientTab === key} disabled={key !== 'all' && !referralsLoaded} onClick={() => setPatientTab(key)}>
                {label}
                <span>{key === 'all' ? patients.length : !referralsLoaded ? '—' : patients.filter((patient) => key === 'current' ? latestReferrals.has(patient.id) : !latestReferrals.has(patient.id)).length}</span>
              </button>
            ))}
          </div>
          {patientTab !== 'all' && <p className="bhc-list-tab-note">{patientTab === 'current' ? 'Patients with recorded referral history.' : 'Registered patients with no referral history.'}</p>}
          <BHCFilterToolbar placeholder="Search name, contact, barangay, or account code..." value={searchKeyword} active={Object.values(filters).some(Boolean)} onSearch={setSearchKeyword}>
            <label>
              Sex
              <select value={filters.gender} onChange={(event) => setFilters({ ...filters, gender: event.target.value })}>
                <option value="">All</option>
                <option>Male</option>
                <option>Female</option>
              </select>
            </label>
            <label>
              Barangay
              <select value={filters.barangay} onChange={(event) => setFilters({ ...filters, barangay: event.target.value })}>
                <option value="">All barangays</option>
                {[...new Set(patients.map((patient) => patient.barangay).filter(Boolean))].sort().map((barangay) => <option key={barangay}>{barangay}</option>)}
              </select>
            </label>
            <button className="bhc-list-filter-button" type="button" onClick={() => setFilters({ gender: '', barangay: '' })}>Clear Filters</button>
          </BHCFilterToolbar>
          {referralError && <p className="patient-alert" role="alert">{referralError}</p>}
          {distributionError && <p className="patient-alert" role="alert">{distributionError}</p>}
          {isLoadingPatients ? (
            <div className="patient-alert">
              <AlertTriangle size={16} />
              Loading patients...
            </div>
          ) : patientError ? (
            <div className="patient-alert">
              <AlertTriangle size={16} />
              {patientError}
            </div>
          ) : filteredPatients.length > 0 ? (
            <div ref={patientCards} className="bhc-scroll-cards" role="region" aria-label="Patient cards" tabIndex={0}>
              <div className="bhc-card-table" role="table" aria-label="Patient list">
                <BHCListHeader columns={['Patient', 'Date & Time', 'Actions']} />
                {filteredPatients.map((patient) => (
                  <PatientListCard
                    key={patient.id}
                    patient={patient}
                    referral={latestReferrals.get(patient.id)}
                    withColumnHeaders
                    selected={selectedPatientId === patient.id}
                    onSelect={() => setSelectedPatientId(patient.id)}
                  >
                    <button
                      className="refer-patient-button"
                      type="button"
                      onClick={() => {
                        setSelectedSpecialty(getPatientAge(patient.dateOfBirth) > 18 ? 'GP' : 'Pedia')
                        setReferralStep(1)
                        setReferralSubmitError('')
                        setHasOtherComplaint(false)
                        setSelectedChiefComplaints([])
                        setPatientForReferral(patient)
                      }}
                    >
                      <Send size={13} />
                      Refer
                    </button>
                    <button
                      className="distribute-patient-button"
                      type="button"
                      aria-haspopup="dialog"
                      disabled={startingDistributionFor !== null}
                      onClick={() => handleWalkInDistribution(patient)}
                    >
                      <Pill size={13} />
                      {startingDistributionFor === patient.id ? 'Opening…' : 'Distribute'}
                    </button>
                    <button className="edit-patient-button" type="button" onClick={() => setPatientForEdit(patient)}>
                      <Edit size={13} />
                      Edit
                    </button>
                  </PatientListCard>
                ))}
              </div>
            </div>
          ) : (
            <div className="patient-alert">
              <AlertTriangle size={16} />
              A patient not found!
            </div>
          )}
        </article>
        {selectedPatient && <BHCPatientDetailsDialog
          key={selectedPatient.id}
          patient={selectedPatient}
          referral={selectedReferral}
          referralsLoaded={referralsLoaded}
          referralError={referralError}
          onClose={() => setSelectedPatientId(null)}
          onEdit={() => { setSelectedPatientId(null); setPatientForEdit(selectedPatient) }}
        />}
      </section>

      {showAddPatient && (
        <div className="patient-modal-backdrop" role="presentation">
          <section className="mc-modal patient-modal bhc-add-patient-modal" role="dialog" aria-modal="true" aria-label="Add new patient form">
            <header className="mc-modal-header">
              <div><span className="bhc-form-eyebrow">Patient Registration</span><h2>Add New Patient</h2><p>Enter the patient’s details. Fields marked * are required.</p></div>
              <button className="mc-modal-close" type="button" aria-label="Close add patient form" disabled={registrationSaving} onClick={() => setShowAddPatient(false)}>
                <X size={18} />
              </button>
            </header>

            <PatientMembershipProvider>
            <form ref={registrationForm} className="mc-modal-form mc-modal-fields patient-form" noValidate onKeyDown={(event) => {
              if (event.key === 'Enter' && event.target.tagName !== 'BUTTON') event.preventDefault()
            }} onSubmit={(event) => {
              event.preventDefault()
              if (registrationStep === 1) { nextRegistrationStep(event.currentTarget); return }
              if (event.nativeEvent.submitter?.name !== 'savePatient') return
              if (event.currentTarget.reportValidity()) handleAddPatient(event)
            }}>
              <ol className="bhc-registration-progress" aria-label="Registration steps"><li aria-current={registrationStep === 1 ? 'step' : undefined}><span>1</span>Personal Information</li><li aria-current={registrationStep === 2 ? 'step' : undefined}><span>2</span>PhilHealth Information</li></ol>
              <section className="mc-modal-fields bhc-registration-step bhc-registration-intake" data-registration-step="1" hidden={registrationStep !== 1}>
              <section className="bhc-registration-panel bhc-registration-personal">
              <div className="patient-registration-heading"><h3 className="bhc-form-section-title">Personal Information</h3><PatientIdScanner formRef={registrationForm} /></div>
              <label>
                <span>First Name *</span>
                <input name="firstName" type="text" required />
              </label>
              <label>
                <span>Middle Name</span>
                <input name="middleName" type="text" />
              </label>
              <label>
                <span>Last Name *</span>
                <input name="lastName" type="text" required />
              </label>
              <label>
                <span>Contact Number *</span>
                <input name="contactNumber" maxLength={11} inputMode="numeric" pattern="[0-9]{1,11}" title="Enter up to 11 digits only" onInput={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 11) }} type="tel" required />
              </label>
              <label>
                <span>Birth Date *</span>
                <div className="birth-date-fields" onInput={(event) => updateRegistrationAge(event.target.form)}>
                  <select name="birthMonth" defaultValue="" aria-label="Birth month" required>
                    <option value="" disabled>Month</option>
                    {birthMonthOptions.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <input name="birthDay" type="number" min="1" max="31" placeholder="Day" aria-label="Birth day" required />
                  <input name="birthYear" type="number" min="1900" max="2100" placeholder="Year" aria-label="Birth year" required />
                </div>
              </label>
              <label>
                <span>Age</span>
                <input type="text" readOnly value={registrationAge === null ? '' : `${registrationAge} ${registrationAge === 1 ? 'year' : 'years'} old`} placeholder="Based on birth date" />
              </label>
              <fieldset className="bhc-registration-sex">
                <legend>Sex *</legend>
                <label><input name="sex" type="radio" value="Male" required /> Male</label>
                <label><input name="sex" type="radio" value="Female" /> Female</label>
              </fieldset>
              <label>
                <span>Civil Status</span>
                <select name="civilStatus" defaultValue="Single">
                  <option>Single</option>
                  <option>Married</option>
                  <option>Widowed</option>
                </select>
              </label>
              </section>
              <section className="bhc-registration-panel bhc-registration-address">
                <h3 className="bhc-form-section-title">Address</h3>
                <label><span>Province</span><input name="province" value="Quezon" readOnly /></label>
                <label><span>City</span><input name="municipality" value="Lucena City" readOnly /></label>
                <label className="bhc-registration-field-wide">
                  <span>Barangay</span>
                  <input name="barangay" value={registrationAddress?.barangay || ''} placeholder="Assigned barangay" readOnly />
                </label>
                <div className="bhc-registration-field-wide bhc-registration-purok">
                  <span>Purok <small>(optional)</small></span>
                  <SearchableReferralSelect name="purokFid" label="Purok"
                    placeholder={!registrationAddress?.puroks ? 'Loading puroks…' : 'Search purok…'}
                    disabled={!registrationAddress?.puroks?.length}
                    items={(registrationAddress?.puroks || []).map((purok) => ({ value: String(purok.fid), label: purok.purok_name }))} />
                </div>
                {registrationAddress?.error ? <div className="bhc-registration-field-wide bhc-registration-address-status">
                  <p role="alert">{registrationAddress.error}</p>
                  <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => {
                    setRegistrationAddress(null)
                    setAddressAttempt((attempt) => attempt + 1)
                  }}>Retry</button>
                </div> : registrationAddress?.puroks?.length === 0 && <p className="bhc-registration-field-wide">No puroks are listed for this barangay.</p>}
              </section>
              </section>
              <section className="mc-modal-fields bhc-registration-step" data-registration-step="2" hidden={registrationStep !== 2}>
                <h3 className="bhc-form-section-title">PhilHealth Information</h3>
                <PatientMembershipFields />
                <DependentInformationFields />
              </section>
              <div className="mc-modal-actions patient-form-actions">
                {registrationSaveError && <p className="bhc-registration-save-error" role="alert">{registrationSaveError}</p>}
                {registrationStep === 2 && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={registrationSaving} onClick={() => setRegistrationStep(1)}><ArrowLeft size={15} />Back</button>}
                {registrationStep === 1 ? <button key="registration-next" className="mc-modal-button mc-modal-primary bhc-registration-next" type="button" disabled={!registrationAddress?.barangay} onClick={(event) => nextRegistrationStep(event.currentTarget.form)}>Next</button> : <button className="mc-modal-button mc-modal-primary" key="registration-save" name="savePatient" type="submit" disabled={registrationSaving}><Check size={15} />{registrationSaving ? 'Saving…' : 'Save Patient'}</button>}
              </div>
            </form>
            </PatientMembershipProvider>
          </section>
        </div>
      )}

      {patientAccount && <PatientAccountCreatedDialog patientAccount={patientAccount} onClose={() => setPatientAccount(null)} />}

      {patientForEdit && (
        <div className="patient-modal-backdrop" role="presentation">
          <section className="mc-modal patient-modal bhc-edit-patient-modal" role="dialog" aria-modal="true" aria-label="Edit patient form">
            <header className="mc-modal-header">
              <h2>Edit Patient</h2>
              <button className="mc-modal-close" type="button" aria-label="Close edit patient form" onClick={() => setPatientForEdit(null)}>
                <X size={18} />
              </button>
            </header>

            <div className="patient-account-details">
              <div>
                <span>Patient</span>
                <strong>{patientForEdit.name}</strong>
              </div>
              <div>
                <span>Username</span>
                <strong>{patientForEdit.username}</strong>
              </div>
              <div>
                <span>Password</span>
                <strong>Original password cannot be viewed again</strong>
              </div>
              <div>
                <span>Barangay</span>
                <strong>{patientForEdit.barangay}</strong>
              </div>
            </div>

            <PatientMembershipProvider key={patientForEdit.id} patient={patientForEdit}>
            <form className="mc-modal-form mc-modal-fields patient-form patient-edit-form" onSubmit={handleUpdatePatient}>
              <PatientMembershipFields />
              <label>
                <span>Contact Number</span>
                <input
                  name="contactNumber" maxLength={11} inputMode="numeric" pattern="[0-9]{1,11}" title="Enter up to 11 digits only" onInput={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 11) }}
                  type="tel"
                  defaultValue={patientForEdit.contactNumber === 'No contact number' ? '' : patientForEdit.contactNumber}
                  required
                />
              </label>
              <label>
                <span>Birth Date</span>
                <div className="birth-date-fields">
                  <select
                    name="birthMonth"
                    defaultValue={getBirthDatePart(patientForEdit.dateOfBirth, 1)}
                    aria-label="Birth month"
                    required
                  >
                    <option value="" disabled>Month</option>
                    {birthMonthOptions.map(([value, label]) => (
                      <option key={value} value={value}>{label}</option>
                    ))}
                  </select>
                  <input
                    name="birthDay"
                    type="number"
                    min="1"
                    max="31"
                    defaultValue={getBirthDatePart(patientForEdit.dateOfBirth, 2)}
                    placeholder="Day"
                    aria-label="Birth day"
                    required
                  />
                  <input
                    name="birthYear"
                    type="number"
                    min="1900"
                    max="2100"
                    defaultValue={getBirthDatePart(patientForEdit.dateOfBirth, 0)}
                    placeholder="Year"
                    aria-label="Birth year"
                    required
                  />
                </div>
              </label>
              <fieldset>
                <legend>Sex</legend>
                <label>
                  <input name="sex" type="radio" value="Male" defaultChecked={patientForEdit.gender === 'Male'} required />
                  Male
                </label>
                <label>
                  <input name="sex" type="radio" value="Female" defaultChecked={patientForEdit.gender === 'Female'} />
                  Female
                </label>
              </fieldset>
              <label>
                <span>Civil Status</span>
                <select name="civilStatus" defaultValue={patientForEdit.civilStatus === 'Not set' ? 'Single' : patientForEdit.civilStatus}>
                  <option>Single</option>
                  <option>Married</option>
                  <option>Widowed</option>
                </select>
              </label>
              <DependentInformationFields />
              <div className="mc-modal-actions patient-form-actions">
                <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setPatientForEdit(null)}>
                  <ArrowLeft size={15} />
                  Back
                </button>
                <button className="mc-modal-button mc-modal-primary" type="submit">
                  <Check size={15} />
                  Save Changes
                </button>
              </div>
            </form>
            </PatientMembershipProvider>
          </section>
        </div>
      )}

      {patientForReferral && (
        <div className="patient-modal-backdrop" role="presentation">
          <section className="mc-modal mc-modal-workflow patient-modal bhc-medical-referral" role="dialog" aria-modal="true" aria-labelledby="bhc-referral-title">
            <header className="mc-modal-header">
              <div>
                <h2 id="bhc-referral-title">Medical Referral Form</h2>
                <p>{patientForReferral.name} · Endorsement to the City Health Office</p>
              </div>
              <button className="mc-modal-close" type="button" aria-label="Close referral form" disabled={submittingReferral} onClick={() => setPatientForReferral(null)}>
                <X size={18} aria-hidden="true" />
              </button>
            </header>

            <ol className="bhc-referral-steps" aria-label="Referral progress">
              {['Patient & Referral Details', 'Vital Signs & Endorsement'].map((label, index) => (
                <li key={label} aria-current={referralStep === index + 1 ? 'step' : undefined}>
                  <span aria-hidden="true">{index + 1}</span>{label}
                </li>
              ))}
            </ol>

            <form id="bhc-medical-referral-form" ref={referralForm} className="mc-modal-form mc-modal-scroll" onSubmit={handleSubmitReferral}>
              <div className="mc-modal-workflow-grid bhc-referral-step" hidden={referralStep !== 1}>
                <div className="mc-modal-workflow-column">
                  <section className="mc-modal-panel bhc-referral-section" aria-labelledby="bhc-referral-patient-heading">
                    <h3 className="mc-modal-panel-heading" id="bhc-referral-patient-heading" tabIndex={-1}>Patient Details</h3>
                    <dl className="bhc-referral-patient-details">
                      {[
                        ['Age / Sex', `${patientForReferral.age} / ${patientForReferral.gender}`],
                        ['Birth Date', patientForReferral.birthDate],
                        ['Contact Number', patientForReferral.contactNumber],
                        ['PhilHealth ID', patientForReferral.philHealthId],
                      ].map(([label, value]) => (
                        <div key={label}>
                          <dt>{label}</dt>
                          <dd>{value || 'Not provided'}</dd>
                        </div>
                      ))}
                      <div className="bhc-referral-address">
                        <dt>Address</dt>
                        <dd>{[patientForReferral.purokName, patientForReferral.barangay, patientForReferral.municipality, patientForReferral.province].filter(Boolean).join(', ') || 'Not provided'}</dd>
                      </div>
                    </dl>
                  </section>

                  <section className="mc-modal-panel bhc-referral-section">
                    <h3 className="mc-modal-panel-heading" id="bhc-referral-specialty-heading">Referral Specialty</h3>
                    <fieldset className="bhc-referral-specialties" aria-labelledby="bhc-referral-specialty-heading">
                      {referralSpecialties.filter((specialty) => specialty !== 'Pedia' || pediaAvailable).map((specialty) => (
                        <label key={specialty}>
                          <input
                            name="specialty"
                            type="radio"
                            value={specialty}
                            checked={selectedSpecialty === specialty}
                            onChange={(event) => setSelectedSpecialty(event.target.value)}
                          />
                          {specialty === 'Other' ? 'Other (Pls. Indicate)' : specialty}
                        </label>
                      ))}
                    </fieldset>
                    {selectedSpecialty === 'Other' && (
                      <label>
                        <span>Other Specialty</span>
                        <input name="otherSpecialty" type="text" placeholder="Indicate specialty" />
                      </label>
                    )}
                  </section>

                  <section className="mc-modal-panel bhc-referral-section">
                    <label>
                      <span>Medical History (BHC)</span>
                      <textarea name="medicalHistory" rows="3" placeholder="Previous illnesses, allergies, operations, current medicines, and relevant history" />
                    </label>
                  </section>
                </div>

                <section className="mc-modal-panel bhc-referral-section">
                  <h3 className="mc-modal-panel-heading">Complaint</h3>
                  <fieldset className="bhc-referral-complaints" aria-describedby="bhc-referral-complaint-help">
                    <legend>Chief Complaint/s</legend>
                    <p id="bhc-referral-complaint-help">Select all that apply. Checked complaints are kept when changing specialty.</p>
                    {[
                      ['related', `Associated with ${selectedSpecialty}`, chiefComplaintGroups.related],
                      ['other', 'Other complaints', chiefComplaintGroups.other],
                    ].map(([group, title, complaints]) => (
                      <div key={group} className={`bhc-referral-complaint-group ${group}`} role="group" aria-labelledby={`bhc-complaints-${group}`}>
                        <div className="bhc-referral-complaint-group-heading">
                          <h4 id={`bhc-complaints-${group}`} aria-live={group === 'related' ? 'polite' : undefined}>{title}</h4>
                          <span>{complaints.length}</span>
                        </div>
                        {group === 'related' && !complaints.length && <p className="bhc-referral-complaint-empty">No preset complaints for this specialty. Choose below or specify another complaint.</p>}
                        <div className="bhc-referral-complaint-options">
                          {complaints.map((complaint) => (
                            <label key={complaint}>
                              <input type="checkbox" name="chiefComplaint" value={complaint}
                                checked={selectedComplaintKeys.has(complaint.trim().toLowerCase())}
                                onChange={(event) => toggleChiefComplaint(complaint, event.target.checked)} />
                              <span>{complaint}</span>
                            </label>
                          ))}
                          {group === 'other' && <label>
                            <input type="checkbox" checked={hasOtherComplaint} onChange={(event) => {
                              setHasOtherComplaint(event.target.checked)
                              setReferralSubmitError('')
                            }} />
                            <span>Other Complaint</span>
                          </label>}
                        </div>
                      </div>
                    ))}
                  </fieldset>

                  {hasOtherComplaint && <label>
                    <span>Specify Other Complaint *</span>
                    <input name="otherComplaint" maxLength={150} required onInput={(event) => {
                      if (event.currentTarget.value.trim()) setReferralSubmitError('')
                    }} />
                  </label>}
                </section>
              </div>

              <div className="mc-modal-workflow-column bhc-referral-step" hidden={referralStep !== 2}>
                <section className="mc-modal-panel bhc-referral-section">
                  <h3 className="mc-modal-panel-heading" tabIndex={-1}>Vital Signs</h3>
                  <div className="bhc-referral-recorded-fields">
                    <label>
                      <span>BHC recorded date &amp; time *</span>
                      <RecordedDateTimeInput name="bhcRecordedAt" automatic />
                    </label>
                    <label>
                      <span>Recorded / prepared by</span>
                      <input value={currentUserName} readOnly />
                    </label>
                  </div>
                  <div className="bhc-referral-vitals-grid">
                    <label><span>BP (mmHg) *</span><input name="bp" type="text" placeholder="120/80" pattern="[0-9]{2,3}/[0-9]{2,3}" title="Use systolic/diastolic, for example 120/80" required /></label>
                    <label><span>RR (breaths/min) *</span><input name="respirationRate" type="number" placeholder="16" min="0" step="any" required /></label>
                    <label><span>CR (bpm) *</span><input name="cardiacRate" type="number" placeholder="72" min="0" step="any" required /></label>
                    <label><span>Oxygen (%) *</span><input name="o2sat" type="number" placeholder="98" min="0" step="any" max="100" required /></label>
                    <label><span>Temp (&deg;C) *</span><input name="temperature" type="number" placeholder="37" min="0" step="any" required /></label>
                    <label><span>Weight (kg) *</span><input name="weight" type="number" placeholder="60" min="0" step="any" required /></label>
                    <label><span>Height (cm) *</span><input name="height" type="number" placeholder="160" min="0" step="any" required /></label>
                  </div>
                </section>

                <section className="mc-modal-panel bhc-referral-section">
                  <h3 className="mc-modal-panel-heading">eKonsult / BHS Profile</h3>
                  <div className="bhc-referral-profile-fields">
                    <fieldset className="bhc-referral-radio-options">
                      <legend>First encounter to eKonsult?</legend>
                      <label><input name="ekonsultEncounter" type="radio" value="Yes" /> Yes</label>
                      <label><input name="ekonsultEncounter" type="radio" value="No" defaultChecked /> No</label>
                    </fieldset>
                    <label>
                      <span>Number of Visit</span>
                      <input name="visitNumber" type="number" min="1" placeholder="if no" />
                    </label>
                    <fieldset className="bhc-referral-radio-options">
                      <legend>Profiled at BHS?</legend>
                      <label><input name="profiledAtBhs" type="radio" value="Yes" /> Yes</label>
                      <label><input name="profiledAtBhs" type="radio" value="No" defaultChecked /> No</label>
                    </fieldset>
                  </div>
                  <label>
                    <span>Referred by</span>
                    <input name="referredBy" type="text" value={currentUserName} readOnly required />
                  </label>
                </section>
              </div>
            </form>

            <footer className="mc-modal-actions">
              {referralSubmitError && <p role="alert">{referralSubmitError}</p>}
              {referralStep === 2 && (
                <button className="mc-modal-button mc-modal-secondary" type="button" disabled={submittingReferral} onClick={() => {
                  setReferralSubmitError('')
                  setReferralStep(1)
                }}>
                  <ArrowLeft size={15} aria-hidden="true" />
                  Back
                </button>
              )}
              {referralStep === 2 ? (
                <button className="mc-modal-button mc-modal-primary" type="submit" form="bhc-medical-referral-form" disabled={submittingReferral}>
                  <Send size={15} aria-hidden="true" />
                  {submittingReferral ? 'Submitting…' : 'Submit Referral'}
                </button>
              ) : (
                <button className="mc-modal-button mc-modal-primary" type="submit" form="bhc-medical-referral-form" formNoValidate>Next</button>
              )}
            </footer>
          </section>
        </div>
      )}
    </div>
  )
}

export default BHCPatientList
