import { useEffect, useState } from 'react'
import { Activity, AlertTriangle, CalendarDays, ClipboardCheck, MapPin, RefreshCw } from 'lucide-react'
import { fetchSurveillanceAdvisory } from '../../../services/gis'
import { dateLabel, displayNumber } from './analyticsDisplay'
import NotificationDialog from './NotificationDialog'
import './DiseaseAlertDialog.css'

function changeLabel(evidence) {
  if (!evidence || evidence.change == null) return 'Unavailable'
  if (evidence.change_percent == null) return `${displayNumber(evidence.change)} more cases · zero baseline`
  const value = Number(evidence.change_percent)
  return `${value > 0 ? '+' : ''}${displayNumber(value)}% vs. baseline`
}

export default function DiseaseAlertDialog({ notification, onClose, onViewMap, onReview, audience = 'recipient' }) {
  const [alert, setAlert] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    if (!notification?.objectId) {
      setError('The disease advisory reference is missing.')
      setLoading(false)
      return () => { active = false }
    }
    fetchSurveillanceAdvisory(notification.objectId, { demo: notification.objectType === 'demo_surveillance_signal' })
      .then((result) => { if (active) setAlert(result) })
      .catch(() => { if (active) setError('Unable to load the full alert details. The CHO message is shown below.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [notification?.objectId])

  const evidence = alert?.evidence
  const observations = evidence?.observations || []
  const advisory = alert?.advisory || notification?.message || ''
  const choReview = audience === 'cho' && alert && !alert.is_published

  return <NotificationDialog title={alert?.disease || notification?.title || 'Disease Alert'} onClose={onClose}>
    <div className="disease-alert-dialog-content" aria-busy={loading}>
      <div className="disease-alert-banner"><AlertTriangle size={20} aria-hidden="true" /><div><strong>{choReview ? 'Disease signal needs CHO review' : 'CHO precautionary health advisory'}</strong><span>This surveillance alert is not confirmation of an outbreak.</span></div></div>
      {loading && <p className="disease-alert-feedback" role="status"><RefreshCw size={15} className="cho-map-spin" />Loading verified alert details…</p>}
      {error && <p className="disease-alert-error" role="status">{error}</p>}
      {alert && <>
        <div className="disease-alert-meta"><span><MapPin size={15} />{alert.barangay}</span><span><CalendarDays size={15} />Reporting month: {dateLabel(alert.period)}</span></div>
        <section className="disease-alert-evidence" aria-label="Reported case evidence">
          <h3><Activity size={17} />Reported case evidence</h3>
          <div className="disease-alert-metrics">
            <div><span>Latest reported cases</span><strong>{displayNumber(evidence?.cases)}</strong></div>
            <div><span>Previous six-month average</span><strong>{displayNumber(evidence?.baseline)}</strong></div>
            <div><span>Change from baseline</span><strong>{changeLabel(evidence)}</strong></div>
          </div>
          {observations.length > 0 && <div className="disease-alert-history" role="region" aria-label="Monthly observations" tabIndex={0}><table><thead><tr><th>Month</th><th>Reported cases</th></tr></thead><tbody>{observations.map((row) => <tr key={row.month}><td>{dateLabel(row.month)}</td><td>{displayNumber(row.cases)}</td></tr>)}</tbody></table></div>}
          <p className="disease-alert-method">{evidence?.method || 'Counts are based on recorded GIS case reports.'}</p>
        </section>
      </>}
      {choReview ? <section className="disease-alert-advisory"><h3><ClipboardCheck size={17} />Suggested CHO response</h3><ul>
        <li>Check the source report and confirm the recent increase with the affected BHC.</li>
        <li>Review the Health Map for the affected purok and the recent case pattern.</li>
        <li>If verified, prepare disease-specific precautions approved by CHO and send them to the affected BHC and patients.</li>
        <li>Continue monitoring monthly reports; describe this as a surveillance signal, not a confirmed outbreak.</li>
      </ul></section> : <section className="disease-alert-advisory"><h3>CHO advisory and recommended precautions</h3><p>{advisory || 'Follow the latest guidance issued by your City Health Office and Barangay Health Center.'}</p></section>}
      {!choReview && <p className="disease-alert-care-note">For questions or symptoms, contact or visit your Barangay Health Center. Follow the guidance provided by local health staff.</p>}
      <footer className="mc-modal-actions">
        {onViewMap && alert && <button type="button" className="mc-modal-button mc-modal-primary" onClick={() => onViewMap(alert)}><MapPin size={16} />View on Health Map</button>}
        {onReview && alert && <button type="button" className="mc-modal-button mc-modal-primary" onClick={() => onReview(alert)}>Review in Analytics</button>}
        <button type="button" className="mc-modal-button" onClick={onClose}>Close</button>
      </footer>
    </div>
  </NotificationDialog>
}
