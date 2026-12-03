import StatusBadge from './StatusBadge'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import ReferralProgress from './ReferralProgress'
import TrackChartDialog from './TrackChartDialog'
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Eye,
  ChevronRight,
  CalendarDays,
  Clock,
  House,
  Phone,
  FileText,
  FlaskConical,
  Pill,
  Stethoscope,
  Syringe,
  UserRound,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'

const latestRecord = Symbol('latest referral')

function TrackPatients({ referrals, workspace = 'bhc', focusPatientId = null }) {
  const isCho = workspace === 'cho'
  const [barangay, setBarangay] = useState('')
  const [searchKeyword, setSearchKeyword] = useState('')
  const [focusedPatientId, setFocusedPatientId] = useState(focusPatientId)
  const [patientId, setPatientId] = useState(focusPatientId)
  const [expandedRecordId, setExpandedRecordId] = useState(focusPatientId != null ? latestRecord : null)
  const referralCards = useRef(null)

  useEffect(() => {
    if (referralCards.current) referralCards.current.scrollTop = 0
  }, [barangay, searchKeyword, focusedPatientId])

  const patientRecords = useMemo(() => {
    const groupedRecords = referrals.reduce((recordsByPatient, referral) => {
      const patientName = typeof referral.patient === 'object' ? referral.patient?.name : referral.patient
      const patientId = referral.patientId || patientName || referral.id
      const existingRecord = recordsByPatient.get(patientId)
      const record = {
        patientId,
        patientName: patientName || 'Patient',
        age: referral.age,
        sex: referral.sex || 'Not set',
        barangay: referral.barangay || 'No barangay',
        contactNumber: referral.contactNumber || 'No contact number',
        referrals: [...(existingRecord?.referrals || []), referral],
      }

      recordsByPatient.set(patientId, record)
      return recordsByPatient
    }, new Map())

    return [...groupedRecords.values()].map((record) => ({
      ...record,
      referrals: record.referrals.sort((first, second) => new Date(second.date) - new Date(first.date)),
    }))
  }, [referrals])

  const filteredPatientRecords = useMemo(() => {
    const keyword = searchKeyword.trim().toLowerCase()
    const filterByPatient = focusedPatientId != null && !keyword
    return patientRecords.filter((record) => (!barangay || record.barangay === barangay) &&
      (!filterByPatient || String(record.patientId) === String(focusedPatientId)) &&
      (!keyword || [
        record.patientName,
        record.barangay,
        record.contactNumber,
        ...record.referrals.flatMap((referral) => [
          referral.code,
          referral.id,
          referral.status,
          referral.specialty,
          referral.chiefComplaint,
          referral.referredFrom,
          referral.referredTo,
        ]),
      ]
        .filter(Boolean)
        .some((value) => String(value).toLowerCase().includes(keyword))),
    )
  }, [patientRecords, searchKeyword, barangay, focusedPatientId])

  const getClinicalSections = (referral) => {
    const consultation = isCho ? referral.consultationDetails?.[0] : null
    const diagnosis = consultation?.diagnosis || referral.otherDiagnosis || 'Awaiting diagnosis'
    return [
      isCho
        ? { label: 'Treatment plan', value: consultation?.treatment_plan || 'No treatment plan recorded', icon: Pill }
        : { label: 'Medication', value: 'No medication recorded', icon: Pill },
      { label: 'Lab Results', value: 'No lab result recorded', icon: FlaskConical },
      { label: 'Diagnosis', value: diagnosis, icon: Stethoscope },
      { label: 'Immunization', value: 'No immunization recorded', icon: Syringe },
    ]
  }

  const record = patientId == null ? null : patientRecords.find((item) => String(item.patientId) === String(patientId))
  const referral = expandedRecordId === latestRecord
    ? record?.referrals[0]
    : record?.referrals.find((item) => (item.code || item.id) === expandedRecordId)

  const rows = filteredPatientRecords.map((chart) => {
    const latest = chart.referrals[0]
    const identity = (
      <>
        <div className="track-chart-avatar" aria-hidden="true"><UserRound size={30} /></div>
        <div className="track-chart-identity">
          <h2>{chart.patientName}</h2>
          <div className="track-chart-demographics">
            <span><CalendarDays aria-hidden="true" />{typeof chart.age === 'number' ? chart.age + ' years old' : chart.age || 'Age not recorded'}</span>
            <span><UserRound aria-hidden="true" />{chart.sex}</span>
            <span><House aria-hidden="true" />{chart.barangay}</span>
            <span><Phone aria-hidden="true" />{chart.contactNumber}</span>
          </div>
        </div>
      </>
    )

    return (
      <article className="track-chart-summary" key={chart.patientId} role={isCho ? undefined : 'row'}>
        {isCho ? identity : <div className="patient-card-identity-cell" role="cell">{identity}</div>}
        <div className="track-chart-reference" role={isCho ? undefined : 'cell'}>
          {isCho && <FileText size={22} aria-hidden="true" />}
          <div>{isCho && <small>Referral Code</small>}<strong>{latest.code || latest.id}</strong></div>
        </div>
        <div className="track-chart-controls" role={isCho ? undefined : 'cell'}>
          <span className="track-chart-badge">{chart.referrals.length} {chart.referrals.length === 1 ? 'record' : 'records'}</span>
          <button className="chart-action" type="button" onClick={() => setPatientId(chart.patientId)}><Eye size={16} aria-hidden="true" />View History<ChevronRight size={14} aria-hidden="true" /></button>
        </div>
      </article>
    )
  })

  return (
    <>
      <div className="bhc-page-heading track-chart-heading">
        <div>
          <span>Patients</span>
          <h1>{isCho ? 'Track Patients' : 'Track Referral'}</h1>
          <p>{isCho ? 'Review electronic health records and referral history.' : 'Monitor submitted referrals, clinical details, and patient transfer progress.'}</p>
        </div>
        <div className="track-header-stats">
          <div><UserRound size={18} /><div><strong>{filteredPatientRecords.length}</strong><small>Patient charts</small></div></div>
          <div><Activity size={18} /><div><strong>{filteredPatientRecords.reduce((total, chart) => total + chart.referrals.length, 0)}</strong><small>Total health records</small></div></div>
        </div>
      </div>

      <section className="bhc-track-page track-chart-page">
        <BHCFilterToolbar placeholder="Search patient, referral code, or status…" value={searchKeyword} onSearch={setSearchKeyword} active={barangay || focusedPatientId != null}>
          <label>Barangay<select value={barangay} onChange={(e) => setBarangay(e.target.value)}><option value="">All barangays</option>
            {[...new Set(patientRecords.map((chart) => chart.barangay))].sort().map((name) => <option key={name}>{name}</option>)}
          </select></label>
          <button type="button" onClick={() => { setBarangay(''); setSearchKeyword(''); setFocusedPatientId(null) }}>Reset Filters</button>
        </BHCFilterToolbar>

        <div ref={referralCards} className="bhc-track-list bhc-scroll-cards" role="region" aria-label="Tracked patient cards" tabIndex={0}>
          {rows.length > 0 ? isCho ? rows : (
            <div className="bhc-card-table bhc-track-results" role="table" aria-label="Tracked referrals">
              <BHCListHeader columns={['Patient', 'Referral Code', 'Actions']} />
              {rows}
            </div>
          ) : (
            <article className="bhc-referral-empty">
              <AlertTriangle size={18} />
              <div>
                <h2>{patientRecords.length ? 'No matching referrals' : 'No tracked referrals yet'}</h2>
                <p>{patientRecords.length
                  ? 'Change your search or filters to see more records.'
                  : isCho ? 'Patient records appear here after a referral is recorded.' : 'Submit a referral from the patient list to start tracking it here.'}</p>
              </div>
            </article>
          )}
        </div>
      </section>
      {record && <TrackChartDialog title="Visit and referral history" patient={record.patientName} onClose={() => { setExpandedRecordId(null); setPatientId(null) }}>
        <div className="track-clinical-grid">
          {getClinicalSections(record.referrals[0]).map((section) => {
            const Icon = section.icon
            return (
              <div className="track-clinical-item" key={section.label}>
                <Icon size={16} />
                <span>{section.label}</span>
                <strong>{section.value}</strong>
              </div>
            )
          })}
        </div>
        <div className="ehr-history">
          {record.referrals.map((item, index) => (
            <section className="ehr-record-row" key={item.id}>
              <div className="ehr-record-summary">
                <div><span>{index === 0 ? 'Latest Record' : 'Old Record'}</span>
                  <strong>{item.specialty} | {item.chiefComplaint}</strong>
                  <p>{new Date(item.date).toLocaleString()} | {isCho && item.referredFrom ? `${item.referredFrom} to ` : ''}{item.referredTo || item.destination}</p>
                </div>
                <div className="track-card-actions"><StatusBadge status={item.status} />
                  <button className="mc-modal-button mc-modal-secondary chart-action" type="button" onClick={() => setExpandedRecordId(item.code || item.id)}>Expand</button>
                </div>
              </div>
            </section>
          ))}
        </div>
      </TrackChartDialog>}
      {referral && <TrackChartDialog title={'Referral details · ' + (referral.code || referral.id)} patient={record.patientName} onClose={() => setExpandedRecordId(null)}>
        <div className="track-expanded-panel">
          <ReferralProgress referral={referral} />

          {isCho && referral.consultationDetails?.map((consultation) => (
            <div className="track-detail-grid" key={consultation.id}>
              <div><Stethoscope size={16} /><span>Consultation diagnosis</span><strong>{consultation.diagnosis}</strong></div>
              <div><Pill size={16} /><span>Treatment plan</span><strong>{consultation.treatment_plan}</strong></div>
              <div><Clock size={16} /><span>Doctor / consultation date</span><strong>{consultation.doctor} · {new Date(consultation.consulted_at).toLocaleString()}</strong></div>
            </div>
          ))}
          <div className="track-detail-grid">
            <div>
              <FileText size={16} />
              <span>Complaint</span>
              <strong>{referral.chiefComplaint}</strong>
            </div>
            <div>
              <Stethoscope size={16} />
              <span>Vitals</span>
              <strong>
                Weight {referral.weight}, Temp {referral.temperature}, BP {referral.bp}, O2 {referral.o2sat},
                Height {referral.height}, RR {referral.respirationRate}, CR {referral.cardiacRate}
              </strong>
            </div>
            <div>
              <Clock size={16} />
              <span>eKonsult / BHS</span>
              <strong>
                First encounter: {referral.ekonsultEncounter}; Visit No: {referral.visitNumber};
                Profiled at BHS: {referral.profiledAtBhs}
              </strong>
            </div>
            <div>
              <Activity size={16} />
              <span>Referred By</span>
              <strong>{referral.referredBy}</strong>
            </div>
          </div>
        </div>
        <footer className="mc-modal-actions"><button type="button" className="mc-modal-button mc-modal-secondary chart-action" onClick={() => setExpandedRecordId(null)}><ArrowLeft size={16} />Back to History</button></footer>
      </TrackChartDialog>}
    </>
  )
}

export default TrackPatients
