import { CalendarDays, House, Phone, UserRound } from 'lucide-react'
import './PatientListCard.css'

export default function PatientListCard({ patient, referral, recordedDate = referral?.date, timeZone, selected, onSelect, withColumnHeaders = false, children }) {
  const date = recordedDate ? (
    <time dateTime={recordedDate}>{new Date(recordedDate).toLocaleString('en-PH', {
      month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone,
    })}</time>
  ) : '—'

  const identity = (
    <>
      <div className="track-chart-avatar" aria-hidden="true"><UserRound size={22} /></div>
      <div className="track-chart-identity">
        <h2>
          <button className="patient-card-name" type="button" aria-label={`View details for ${patient.name}`}>
            {patient.name}
          </button>
        </h2>
        <div className="track-chart-demographics">
          <span><CalendarDays aria-hidden="true" />{typeof patient.age === 'number' ? `${patient.age} years old` : patient.age}</span>
          <span><UserRound aria-hidden="true" />{patient.gender}</span>
          {patient.barangay && <span><House aria-hidden="true" />{patient.barangay}</span>}
          {patient.contactNumber && <span><Phone aria-hidden="true" />{patient.contactNumber}</span>}
        </div>
      </div>
    </>
  )

  return (
    <article className={`track-chart-summary patient-list-card${selected ? ' is-selected' : ''}`} role={withColumnHeaders ? 'row' : undefined} onClick={onSelect}>
      {withColumnHeaders ? <div className="patient-card-identity-cell" role="cell">{identity}</div> : identity}
      {withColumnHeaders ? (
        <div className="patient-card-date" role="cell">{date}</div>
      ) : (
        <dl className="track-chart-reference patient-card-referral">
          <div>
            <dt>Reason</dt>
            <dd>{referral?.chiefComplaint || 'No referral recorded'}</dd>
          </div>
          <div>
            <dt>Recorded Time &amp; Date</dt>
            <dd>{date}</dd>
          </div>
        </dl>
      )}
      <div className="track-chart-controls patient-row-actions" role={withColumnHeaders ? 'cell' : undefined} onClick={(event) => event.stopPropagation()}>
        {children}
      </div>
    </article>
  )
}
