import StatusBadge from '../shared/StatusBadge'
import PatientMembershipFields, { PatientMembershipProvider, DependentInformationFields } from '../shared/PatientMembershipFields'
import PatientListCard from '../shared/PatientListCard'
import PatientAccountCreatedDialog from '../shared/PatientAccountCreatedDialog'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Check, Eye, UserPlus, X, Phone, CalendarDays, Stethoscope, HeartPulse, Weight, Thermometer, Activity, Ruler, Droplets, ExternalLink } from 'lucide-react'
import { fetchPatients, createPatient, getPatientAccountCode } from '../../../services/patients'
import { fetchLucenaAddress } from '../../../services/users'

const choPatientTabs = [
  ['all', 'All Patients', ''],
  ['current', 'Current', 'Patients with an active referral.'],
  ['new', 'New', 'Registered patients with no referral history.'],
  ['discharged', 'Discharged', 'Patients whose latest referral is completed and who have no active referrals.'],
]
const opdPatientTabs = [
  ['all', 'All Patients', ''],
  ['current', 'Active Referrals', 'Patients with a pending or ongoing referral.'],
  ['recent', 'Recently Registered', 'Patients registered in the last 7 days.'],
]
const emptyFilters = { gender: '', barangay: '', recordedDate: '', registeredFrom: '', registeredTo: '' }
const defaultSort = { key: 'name', direction: 'asc' }
const newestFirst = { key: 'registered', direction: 'desc' }
const sortFields = [['name', 'Patient name'], ['contact', 'Contact number'], ['reason', 'Referral reason'], ['date', 'Recorded date']]
const opdSortOptions = [
  ['name-asc', 'Name (A–Z)'],
  ['name-desc', 'Name (Z–A)'],
  ['registered-desc', 'Newest First'],
  ['registered-asc', 'Oldest First'],
]
const registrationDateFormat = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })

function getRegistrationDateKey(value) {
  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? registrationDateFormat.format(timestamp) : ''
}

function getLocalDateKey(value) {
  if (!value) return ''
  const date = new Date(value)
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

function CHOPatientList({ patients: providedPatients = null, referrals = [], onViewEhr, role = 'cho', loading, onPatientSaved, renderPatientActions }) {
  const isOPD = role === 'opd'
  const patientTabs = isOPD ? opdPatientTabs : choPatientTabs
  const registrationFormId = useId()
  const [selectedSort, setSelectedSort] = useState(null)
  const [listTab, setListTab] = useState('all')
  const tabDefaultSort = listTab === 'recent' ? newestFirst : defaultSort
  const sort = selectedSort ?? tabDefaultSort
  const [detailTab, setDetailTab] = useState('vitals')
  const [filters, setFilters] = useState(emptyFilters)
  const [showAddPatient, setShowAddPatient] = useState(false)
  const [selectedPatientId, setSelectedPatientId] = useState(null)
  const [fetchedPatients, setPatients] = useState([])
  const patients = providedPatients || fetchedPatients
  const [isSaving, setIsSaving] = useState(false)
  const [createdPatient, setCreatedPatient] = useState(null)
  const [addressData, setAddressData] = useState(null)
  const [addressError, setAddressError] = useState('')
  const [addressFields, setAddressFields] = useState({
    region: 'Region IV-A',
    province: '',
    municipality: '',
    barangay: '',
  })
  const [searchKeyword, setSearchKeyword] = useState('')
  const [isLoadingPatients, setIsLoadingPatients] = useState(true)
  const [patientError, setPatientError] = useState('')
  const [saveError, setSaveError] = useState('')
  const patientCards = useRef(null)
  const detailsDialog = useRef(null)

  useEffect(() => {
    if (providedPatients) return undefined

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
  }, [providedPatients])

  useEffect(() => {
    if (!showAddPatient || addressData) return undefined
    let isMounted = true

    const loadAddressData = async () => {
      try {
        const lucenaAddress = await fetchLucenaAddress()
        if (!isMounted) return

        setAddressData(lucenaAddress)
        setAddressFields({
          region: lucenaAddress.region?.display_name || '',
          province: '',
          municipality: '',
          barangay: '',
        })
      } catch {
        if (isMounted) {
          setAddressError('Unable to load barangays. Close the form and reopen it to retry.')
        }
      }
    }

    loadAddressData()

    return () => {
      isMounted = false
    }
  }, [addressData, showAddPatient])

  const regionOptions = addressData?.region?.display_name ? [addressData.region.display_name] : ['Region IV-A']
  const provinceOptions = addressFields.region && addressData?.province?.name ? [addressData.province.name] : []
  const municipalityOptions = addressFields.province && addressData?.city?.name ? [addressData.city.name] : []
  const barangayOptions = isOPD || addressFields.municipality ? addressData?.barangays || [] : []

  const updateAddressField = (field, value) => {
    setAddressFields((currentFields) => {
      const nextFields = { ...currentFields, [field]: value }

      if (field === 'region') {
        nextFields.province = ''
        nextFields.municipality = ''
        nextFields.barangay = ''
      }

      if (field === 'province') {
        nextFields.municipality = ''
        nextFields.barangay = ''
      }

      if (field === 'municipality') {
        nextFields.barangay = ''
      }

      return nextFields
    })
  }

  const { latestReferrals, activePatients } = useMemo(() => {
    const result = new Map()
    const activePatients = new Set()
    for (const referral of [...referrals].sort((a, b) => new Date(b.date) - new Date(a.date))) {
      if (!result.has(referral.patientId)) result.set(referral.patientId, referral)
      if (!(isOPD && referral.isWalkIn) && !['completed', 'cancelled', 'rejected'].includes(referral.status)) activePatients.add(referral.patientId)
    }
    return { latestReferrals: result, activePatients }
  }, [isOPD, referrals])
  const registrationDates = useMemo(() => (
    isOPD ? new Map(patients.map((patient) => [patient.id, getRegistrationDateKey(patient.createdAt)])) : null
  ), [isOPD, patients])
  const today = registrationDateFormat.format(new Date())
  const recentStart = new Date(Date.parse(today) - 6 * 86400000).toISOString().slice(0, 10)
  const { registeredFrom, registeredTo } = filters
  const hasRegistrationDateFilter = Boolean(registeredFrom || registeredTo)
  const invalidDateRange = Boolean(registeredFrom && registeredTo && registeredFrom > registeredTo)
  const matchesTab = (patient, tab) => {
    const referral = latestReferrals.get(patient.id)
    const hasActiveReferral = activePatients.has(patient.id)
    if (tab === 'current') return hasActiveReferral
    if (tab === 'recent') {
      const date = registrationDates.get(patient.id)
      return date >= recentStart && date <= today
    }
    if (tab === 'new') return !referral
    if (tab === 'discharged') return !hasActiveReferral && referral?.status === 'completed'
    return true
  }
  const searchTerm = searchKeyword.trim().toLowerCase()
  const filteredPatients = patients.filter((patient) => {
    if (!matchesTab(patient, listTab)) return false
    if (filters.gender && patient.gender !== filters.gender) return false
    if (filters.barangay && patient.barangay !== filters.barangay) return false
    if (filters.recordedDate && getLocalDateKey(latestReferrals.get(patient.id)?.date) !== filters.recordedDate) return false
    if (hasRegistrationDateFilter && !invalidDateRange) {
      const date = registrationDates.get(patient.id)
      if (!date || (registeredFrom && date < registeredFrom) || (registeredTo && date > registeredTo)) return false
    }
    return !searchTerm || [patient.name, patient.contactNumber, patient.barangay, patient.municipality, getPatientAccountCode(patient)]
      .some((value) => String(value || '').toLowerCase().includes(searchTerm))
  }).sort((a, b) => {
    const direction = sort.direction === 'asc' ? 1 : -1
    if (sort.key === 'registered') {
      const aTime = Date.parse(a.createdAt)
      const bTime = Date.parse(b.createdAt)
      if (!Number.isFinite(aTime)) return Number.isFinite(bTime) ? 1 : a.name.localeCompare(b.name)
      if (!Number.isFinite(bTime)) return -1
      return direction * (aTime - bTime) || a.name.localeCompare(b.name)
    }
    const getValue = (patient) => {
      if (sort.key === 'name') return patient.name
      if (sort.key === 'contact') return patient.contactNumber
      const referral = latestReferrals.get(patient.id)
      return sort.key === 'reason' ? referral?.chiefComplaint || '' : referral?.date || ''
    }
    return direction * String(getValue(a)).localeCompare(String(getValue(b)), undefined, { numeric: true })
  })
  const selectedPatient = patients.find((patient) => patient.id === selectedPatientId) || null
  const selectedReferral = selectedPatient ? latestReferrals.get(selectedPatient.id) : null
  const isDetailsOpen = Boolean(selectedPatient)
  const activeTabNote = patientTabs.find(([key]) => key === listTab)[2]
  const selectPatient = (id) => { setSelectedPatientId(id); setDetailTab('vitals') }

  useEffect(() => {
    if (patientCards.current) patientCards.current.scrollTop = 0
  }, [listTab, searchKeyword, filters, sort])

  useEffect(() => {
    const dialog = detailsDialog.current
    if (!isDetailsOpen || !dialog) return
    const previouslyFocused = document.activeElement
    dialog.showModal()
    return () => {
      dialog.close()
      if (previouslyFocused?.isConnected) previouslyFocused.focus()
    }
  }, [isDetailsOpen])

  const savePatient = async (event) => {
    event.preventDefault()
    if (isSaving) return
    setIsSaving(true)
    setSaveError('')
    try {
      const saved = await createPatient(new FormData(event.currentTarget))
      const patient = { ...saved, generatedPassword: '' }
      if (onPatientSaved) {
        onPatientSaved(patient)
      } else {
        setPatients((current) => [patient, ...current.filter((item) => item.id !== patient.id)])
        setPatientError('')
      }
      setCreatedPatient(saved)
      setShowAddPatient(false)
    } catch { setSaveError('Unable to save patient. Check the details and try again.') }
    finally { setIsSaving(false) }
  }

  const patientRows = filteredPatients.map((patient) => (
    <PatientListCard
      key={patient.id}
      patient={patient}
      referral={latestReferrals.get(patient.id)}
      recordedDate={isOPD ? registrationDates.get(patient.id) && patient.createdAt : undefined}
      timeZone={isOPD ? 'Asia/Manila' : undefined}
      selected={selectedPatientId === patient.id}
      onSelect={() => selectPatient(patient.id)}
      withColumnHeaders={isOPD}
    >
      <button type="button" onClick={() => selectPatient(patient.id)}><Eye aria-hidden="true" />View Details</button>
      {renderPatientActions?.(patient)}
      {onViewEhr && (
        <button type="button" onClick={() => onViewEhr(patient)}><ExternalLink aria-hidden="true" />Health Record</button>
      )}
    </PatientListCard>
  ))

  const sexFilter = (
    <label>
      Sex
      <select value={filters.gender} onChange={(event) => setFilters({ ...filters, gender: event.target.value })}>
        <option value="">{isOPD ? 'All' : 'All sexes'}</option>
        <option>Male</option>
        <option>Female</option>
      </select>
    </label>
  )

  return (
    <>
      {createdPatient && <PatientAccountCreatedDialog patientAccount={createdPatient} onClose={() => setCreatedPatient(null)} />}
      <section className="cho-patient-list">
        <header className="cho-page-heading bhc-list-topbar">
          <div>
            <span>Patients</span>
            <h1>Patient List</h1>
            <p>{isOPD ? 'View and register patients across all Lucena City barangays.' : 'View patient records and referral history.'}</p>
          </div>
          <button className="add-patient-button" type="button" onClick={() => {
            setSaveError('')
            setAddressError('')
            if (isOPD) updateAddressField('barangay', '')
            setShowAddPatient(true)
          }}>
            <UserPlus size={14} />Add Patient
          </button>
        </header>
        <div className="bhc-list-tabs" role="group" aria-label="Patient categories">
          {patientTabs.map(([key, label]) => (
            <button key={key} type="button" aria-pressed={listTab === key} onClick={() => {
              if (isOPD && key !== listTab) setSelectedSort(null)
              setListTab(key)
            }}>
              {label}<span>{patients.filter((patient) => matchesTab(patient, key)).length}</span>
            </button>
          ))}
        </div>
        {activeTabNote && <p className="cho-patient-category-note">{activeTabNote}</p>}
        <BHCFilterToolbar
          placeholder="Search name, contact, barangay, or account code..."
          value={searchKeyword}
          onSearch={setSearchKeyword}
          active={Object.values(filters).some(Boolean) || sort.key !== tabDefaultSort.key || sort.direction !== tabDefaultSort.direction}
        >
          {!isOPD && sexFilter}
          <label>
            Barangay
            <select value={filters.barangay} onChange={(event) => setFilters({ ...filters, barangay: event.target.value })}>
              <option value="">{isOPD ? 'All Barangays' : 'All barangays'}</option>
              {[...new Set(patients.map((patient) => patient.barangay).filter(Boolean))].sort().map((value) => <option key={value}>{value}</option>)}
            </select>
          </label>
          {isOPD ? (
            <>
              <label>
                Registered From
                <input type="date" value={registeredFrom} max={registeredTo || undefined} aria-invalid={invalidDateRange || undefined} onChange={(event) => setFilters({ ...filters, registeredFrom: event.target.value })} />
              </label>
              <label>
                Registered To
                <input type="date" value={registeredTo} min={registeredFrom || undefined} aria-invalid={invalidDateRange || undefined} onChange={(event) => setFilters({ ...filters, registeredTo: event.target.value })} />
              </label>
              {sexFilter}
              <label>
                Sort by
                <select value={`${sort.key}-${sort.direction}`} onChange={(event) => {
                  const [key, direction] = event.target.value.split('-')
                  setSelectedSort({ key, direction })
                }}>
                  {opdSortOptions.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
                </select>
              </label>
            </>
          ) : (
            <>
              <label>
                Recorded Date
                <input type="date" value={filters.recordedDate} onChange={(event) => setFilters({ ...filters, recordedDate: event.target.value })} />
              </label>
              <label>
                Sort by
                <select value={sort.key} onChange={(event) => setSelectedSort({ ...sort, key: event.target.value })}>
                  {sortFields.map(([key, label]) => <option value={key} key={key}>{label}</option>)}
                </select>
              </label>
              <label>
                Sort order
                <select value={sort.direction} onChange={(event) => setSelectedSort({ ...sort, direction: event.target.value })}>
                  <option value="asc">Ascending</option>
                  <option value="desc">Descending</option>
                </select>
              </label>
            </>
          )}
          <button type="button" onClick={() => { setFilters(emptyFilters); setSelectedSort(null) }}>Clear Filters</button>
          {invalidDateRange && <p className="patient-alert" role="alert">Registered From must be on or before Registered To.</p>}
        </BHCFilterToolbar>

        {(providedPatients ? loading : isLoadingPatients) ? (
          <p className="patient-alert" role="status">Loading patients...</p>
        ) : patientError ? (
          <div className="patient-alert" role="alert"><AlertTriangle size={16} />{patientError}</div>
        ) : filteredPatients.length > 0 ? (
          <div ref={patientCards} className="bhc-scroll-cards" role="region" aria-label="Patient cards" tabIndex={0}>
            {isOPD ? (
              <div className="bhc-card-table opd-patient-table" role="table" aria-label="Patient list">
                <BHCListHeader columns={['Patient', 'Date Registered', 'Actions']} />
                {patientRows}
              </div>
            ) : patientRows}
          </div>
        ) : (
          <p className="patient-alert">No matching patients found.</p>
        )}
      </section>

      {selectedPatient && (
        <dialog
          ref={detailsDialog}
          className="mc-modal cho-patient-preview bhc-patient-details-dialog"
          aria-labelledby="cho-patient-details-title"
          onCancel={() => setSelectedPatientId(null)}
        >
          <header className="mc-modal-header">
            <h2 id="cho-patient-details-title">Patient Details</h2>
            <div className="cho-patient-details-actions">
              {onViewEhr && <button className="mc-modal-button mc-modal-secondary mc-modal-icon-button" type="button" aria-label="Open patient health record" onClick={() => onViewEhr(selectedPatient)}><ExternalLink size={15} /></button>}
              <button className="mc-modal-close" type="button" autoFocus aria-label="Close patient details" onClick={() => setSelectedPatientId(null)}><X size={16} /></button>
            </div>
          </header>
          <div className="cho-patient-preview-identity"><span className="cho-patient-initials" aria-hidden="true">{selectedPatient.name.split(' ').map((part) => part[0]).slice(0, 2).join('')}</span><div><h3>{selectedPatient.name}</h3><p>{selectedPatient.age} · {selectedPatient.gender}</p></div><div className="cho-patient-contact"><p><Phone size={12} />{selectedPatient.contactNumber}</p><p>{selectedPatient.barangay}</p></div></div>
          <h3>Visit Info</h3><dl className="cho-visit-info">{[['Recorded Time & Date', selectedReferral?.date ? new Date(selectedReferral.date).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' }) : null], ['Assigned Doctor', selectedReferral?.assignedDoctor], ['Reason', selectedReferral?.chiefComplaint], ['Status', selectedReferral?.status]].map(([label, value]) => <div key={label}><dt>{label === 'Recorded Time & Date' ? <CalendarDays size={11} /> : label === 'Assigned Doctor' ? <Stethoscope size={11} /> : null}{label}</dt><dd>{label === 'Status' && value ? <StatusBadge status={value} /> : value || 'No referral recorded'}</dd></div>)}</dl>
          <section className="cho-emergency-contact"><h3>Emergency Contact</h3><div><span className="cho-contact-icon"><Phone size={16} /></span><p>No emergency contact recorded.</p></div></section>
          <div className="bhc-list-tabs cho-detail-tabs" aria-label="Patient detail sections">{[['vitals', 'Vitals'], ['records', 'Medical Records'], ['medicines', 'Medications'], ['information', 'Patient Information']].map(([key, label]) => <button className="mc-modal-choice" key={key} type="button" aria-pressed={detailTab === key} onClick={() => setDetailTab(key)}>{label}</button>)}</div>
          {detailTab === 'information' && <dl>{[['Birth Date', selectedPatient.birthDate], ['Civil Status', selectedPatient.civilStatus], ['Barangay', selectedPatient.barangay], ['Municipality', selectedPatient.municipality], ['Province', selectedPatient.province], ['Region', selectedPatient.region], ['PhilHealth Status', selectedPatient.philHealthStatus], ['PhilHealth ID', selectedPatient.philHealthId]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || 'Not provided'}</dd></div>)}</dl>}
          {detailTab === 'vitals' && <><p>From the latest recorded referral.</p><dl className="cho-patient-vitals">{[['Blood Pressure', selectedReferral?.bp, Activity], ['Weight', selectedReferral?.weight, Weight], ['Temperature', selectedReferral?.temperature, Thermometer], ['Heart Rate', selectedReferral?.cardiacRate, HeartPulse], ['Oxygen Saturation', selectedReferral?.o2sat, Droplets], ['Height', selectedReferral?.height, Ruler]].map(([label, value, Icon]) => <div key={label}><span className="cho-vital-icon"><Icon size={16} /></span><div><dt>{label}</dt><dd>{value || 'Not recorded'}</dd></div></div>)}</dl></>}
          {detailTab === 'records' && (
            <div className="cho-patient-medical-records">
              {selectedReferral?.consultationDetails?.length ? selectedReferral.consultationDetails.map((record) => (
                <article key={record.id}>
                  <h3>Consultation</h3>
                  <p>{record.consulted_at ? new Date(record.consulted_at).toLocaleDateString('en-PH') : 'Date not recorded'}</p>
                  <dl>
                    <div><dt>Diagnosis</dt><dd>{record.diagnosis || 'Not recorded'}</dd></div>
                    <div><dt>Treatment Plan</dt><dd>{record.treatment_plan || 'Not recorded'}</dd></div>
                  </dl>
                </article>
              )) : <p>No consultation recorded for the latest referral.</p>}
              {onViewEhr && (
                <button className="mc-modal-button mc-modal-secondary request-view-button" type="button" onClick={() => onViewEhr(selectedPatient)}>
                  <ExternalLink size={13} />Open full health record
                </button>
              )}
            </div>
          )}
          {detailTab === 'medicines' && <div className="cho-patient-medicine-history">{selectedPatient.medicineDistributions?.length ? selectedPatient.medicineDistributions.map((item) => <article key={item.id}><h3>{item.medicineName}</h3><p>{item.quantity} issued · {item.distributedAt}</p><p>{item.instructions}</p></article>) : <p>No medicine distribution recorded.</p>}</div>}
        </dialog>
      )}

      {showAddPatient && (
        <div className="patient-modal-backdrop" role="presentation">
          <section aria-modal="true" role="dialog" className={`mc-modal mc-modal-workflow patient-modal cho-add-patient-modal${isOPD ? ' opd-add-patient-modal' : ''}`} aria-label="Add new patient form">
            <header className="mc-modal-header">
              <div>{!isOPD && <span className="cho-form-eyebrow">Patient Registration</span>}<h2>Add New Patient</h2><p>Fields marked * are required.</p></div>
              <button className="mc-modal-close" type="button" aria-label="Close add patient form" disabled={isSaving} onClick={() => setShowAddPatient(false)}>
                <X size={18} />
              </button>
            </header>

            <PatientMembershipProvider>
            <form id={registrationFormId} className="mc-modal-form mc-modal-scroll patient-form" onSubmit={savePatient}>
              <section className="cho-registration-section">
                <h3 className="cho-form-section-title">Personal Information</h3>
                <label><span>First Name *</span><input name="firstName" type="text" autoComplete="given-name" required /></label>
                <label><span>Middle Name</span><input name="middleName" type="text" /></label>
                <label><span>Last Name *</span><input name="lastName" type="text" autoComplete="family-name" required /></label>
                <label><span>Contact Number</span><input name="contactNumber" maxLength={11} inputMode="numeric" pattern="[0-9]{1,11}" title="Enter up to 11 digits only" onInput={(event) => { event.currentTarget.value = event.currentTarget.value.replace(/[^0-9]/g, '').slice(0, 11) }} type="tel" /></label>
                <label><span>Birth Date</span><input name="birthDate" type="date" /></label>
                <fieldset className="cho-registration-sex">
                  <legend>Sex</legend>
                  <label><input name="sex" value="Male" type="radio" /> Male</label>
                  <label><input name="sex" value="Female" type="radio" /> Female</label>
                </fieldset>
                <label><span>Civil Status</span><select name="civilStatus" defaultValue="Single"><option>Single</option><option>Married</option><option>Widowed</option></select></label>
              </section>
              <section className="cho-registration-section">
                <h3 className="cho-form-section-title">PhilHealth Information</h3>
                <PatientMembershipFields />
                <h3 className="cho-form-section-title">Address Information</h3>
                {addressError && <p className="cho-form-error" role="alert">{addressError}</p>}
                {!isOPD && (
                  <>
                    <label>
                      <span>Region</span>
                      <select name="region" value={addressFields.region} onChange={(event) => updateAddressField('region', event.target.value)}>
                        {regionOptions.map((region) => <option key={region}>{region}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>Province</span>
                      <select name="province" value={addressFields.province} onChange={(event) => updateAddressField('province', event.target.value)}>
                        <option value="">Select Province</option>
                        {provinceOptions.map((province) => <option key={province}>{province}</option>)}
                      </select>
                    </label>
                    <label>
                      <span>Municipality/City</span>
                      <select name="municipality" value={addressFields.municipality} onChange={(event) => updateAddressField('municipality', event.target.value)} disabled={!addressFields.province}>
                        <option value="">Select Municipality</option>
                        {municipalityOptions.map((municipality) => <option key={municipality}>{municipality}</option>)}
                      </select>
                    </label>
                  </>
                )}
                <label className={isOPD ? 'opd-registration-barangay' : undefined}>
                  <span>Barangay *</span>
                  <select
                    name="barangay"
                    required
                    value={addressFields.barangay}
                    onChange={(event) => updateAddressField('barangay', event.target.value)}
                    disabled={!barangayOptions.length}
                  >
                    <option value="">{addressData || addressError ? 'Select Barangay' : 'Loading barangays…'}</option>
                    {barangayOptions.map((barangay) => <option key={barangay}>{barangay}</option>)}
                  </select>
                </label>
                <DependentInformationFields />
              </section>
            </form>
            </PatientMembershipProvider>
            <footer className="mc-modal-actions">
              {saveError && <p role="alert">{saveError}</p>}
              <button className="mc-modal-button mc-modal-secondary" type="button" disabled={isSaving} onClick={() => setShowAddPatient(false)}>
                <ArrowLeft size={15} />
                Cancel
              </button>
              <button className="mc-modal-button mc-modal-primary" type="submit" form={registrationFormId} disabled={isSaving || !barangayOptions.length}>
                <Check size={15} />
                {isSaving ? 'Saving…' : 'Save Patient'}
              </button>
            </footer>
          </section>
        </div>
      )}
    </>
  )
}

export default CHOPatientList
