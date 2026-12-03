import StatusBadge from '../shared/StatusBadge'
import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Eye, Loader2, RotateCcw, UserRound } from 'lucide-react'
import DocPatientRecordDialog from './DocPatientRecordDialog'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import { reportDate } from '../../../services/csvExport'
import './DocConsultationLayout.css'
import './DocRecordLists.css'

const formatDate = (value) => value ? new Date(value).toLocaleDateString('en-PH', {
  timeZone: 'Asia/Manila', month: 'short', day: 'numeric', year: 'numeric',
}) : 'Not recorded'

function DocPatientList({ referrals = [], isLoading = false, errorMessage = '' }) {
  const [searchKeyword, setSearchKeyword] = useState('')
  const [barangayFilter, setBarangayFilter] = useState('')
  const [dateFilter, setDateFilter] = useState('')
  const [selectedPatientId, setSelectedPatientId] = useState(null)
  const results = useRef(null)

  const patients = useMemo(() => {
    const byPatient = new Map()
    const sortedReferrals = [...referrals].sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    sortedReferrals.forEach((referral) => {
      if (!referral.patientId || byPatient.has(referral.patientId)) return
      byPatient.set(referral.patientId, {
        id: referral.patientId,
        name: referral.patient,
        contactNumber: referral.contactNumber,
        gender: referral.sex,
        age: typeof referral.age === 'number' ? referral.age + ' years old' : referral.age || 'Age not set',
        birthDate: referral.birthDate || 'No DOB',
        barangay: referral.barangay,
        municipality: 'Lucena City',
        status: referral.status,
        latestReferral: referral.code,
        referralDate: referral.date || '',
        chiefComplaint: referral.chiefComplaint,
      })
    })
    return [...byPatient.values()]
  }, [referrals])

  const barangayOptions = useMemo(() => [
    { value: '', label: 'All Barangays' },
    ...[...new Set(patients.map((patient) => patient.barangay?.trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b)).map((barangay) => ({ value: barangay, label: barangay })),
  ], [patients])

  const filteredPatients = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase()
    return patients.filter((patient) => (
      [patient.name, patient.contactNumber, patient.barangay, patient.municipality, patient.latestReferral]
        .some((value) => String(value || '').toLowerCase().includes(keyword))
      && (!barangayFilter || patient.barangay?.trim() === barangayFilter)
      && (!dateFilter || reportDate(patient.referralDate).slice(0, 10) === dateFilter)
    ))
  }, [patients, searchKeyword, barangayFilter, dateFilter])

  const selectedPatient = patients.find((patient) => patient.id === selectedPatientId)
  const scrollToStart = () => { if (results.current) results.current.scrollTop = 0 }
  const clearFilters = () => {
    setSearchKeyword('')
    setBarangayFilter('')
    setDateFilter('')
    scrollToStart()
  }

  return (
    <section className="doc-record-list-page" aria-label="Assigned patients">
      <div className="doc-page-heading">
        <div><span>Patient</span><h1>Patient List</h1><p>Search, filter, and review patient records assigned to you.</p></div>
      </div>

      <BHCFilterToolbar placeholder="Search patient, barangay, or referral…"
        searchLabel="Search assigned patients" value={searchKeyword}
        onSearch={(value) => { setSearchKeyword(value); scrollToStart() }} active={Boolean(barangayFilter || dateFilter)}>
        <label>Barangay
          <SearchableReferralSelect name="patientBarangayFilter" label="Barangay"
            placeholder="Search barangays…" value={barangayFilter} items={barangayOptions}
            onValueChange={(value) => { setBarangayFilter(value); scrollToStart() }} />
        </label>
        <label>Latest Referral Date
          <input type="date" value={dateFilter} onChange={(event) => { setDateFilter(event.target.value); scrollToStart() }} />
        </label>
        <button type="button" onClick={clearFilters}><RotateCcw size={15} aria-hidden="true" />Reset Filters</button>
      </BHCFilterToolbar>

      <div ref={results} className="doc-record-list-scroll" role="region" aria-label="Assigned patient records" tabIndex={0} aria-busy={isLoading}>
        {isLoading ? (
          <div className="doc-record-empty" role="status"><Loader2 className="cho-map-spin" size={24} aria-hidden="true" /><p>Loading assigned patients…</p></div>
        ) : errorMessage ? (
          <div className="patient-alert" role="alert"><AlertTriangle size={18} aria-hidden="true" />{errorMessage}</div>
        ) : filteredPatients.length > 0 ? (
          <div className="doc-record-table doc-patient-record-table" role="table" aria-label="Assigned patients">
            <BHCListHeader columns={['Patient', 'Barangay', 'Latest Referral', 'Status', 'Actions']} />
            {filteredPatients.map((patient) => (
              <article key={patient.id} className="doc-record-row doc-patient-record-row" role="row"
                onClick={() => setSelectedPatientId(patient.id)}>
                <div className="doc-record-identity" role="cell">
                  <span className="doc-record-avatar" aria-hidden="true"><UserRound size={20} /></span>
                  <div><h3>{patient.name}</h3><p>{patient.age} · {patient.gender}</p></div>
                </div>
                <div className="doc-record-cell doc-record-location" role="cell">
                  <span className="doc-record-mobile-label">Barangay</span>
                  <strong>{patient.barangay || 'Not recorded'}</strong><small>{patient.municipality}</small>
                </div>
                <div className="doc-record-cell doc-record-details" role="cell">
                  <span className="doc-record-mobile-label">Latest Referral</span>
                  <strong>{patient.latestReferral}</strong>
                  {patient.referralDate && <time dateTime={patient.referralDate}>{formatDate(patient.referralDate)}</time>}
                </div>
                <div className="doc-record-cell doc-record-status" role="cell">
                  <span className="doc-record-mobile-label">Status</span><StatusBadge status={patient.status} />
                </div>
                <div className="doc-record-actions" role="cell">
                  <button className="doc-record-button" type="button" aria-haspopup="dialog"
                    aria-label={'View record for ' + patient.name} onClick={(event) => {
                      event.stopPropagation()
                      setSelectedPatientId(patient.id)
                    }}><Eye size={14} aria-hidden="true" />View Record</button>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="doc-record-empty" role="status">
            <UserRound size={25} aria-hidden="true" /><h2>No assigned patients found</h2>
            <p>{searchKeyword || barangayFilter || dateFilter ? 'Try another search or reset your filters.' : 'Accepted referrals will appear here.'}</p>
            {(searchKeyword || barangayFilter || dateFilter) && <button className="doc-record-button" type="button" onClick={clearFilters}>Clear Filters</button>}
          </div>
        )}
      </div>

      {selectedPatient && <DocPatientRecordDialog patient={selectedPatient}
        referrals={referrals.filter((referral) => referral.patientId === selectedPatientId)}
        onClose={() => setSelectedPatientId(null)} />}
    </section>
  )
}

export default DocPatientList
