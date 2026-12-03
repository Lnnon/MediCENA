import { useSuccessToast } from './appToast'
import StatusBadge from './StatusBadge'
import { useEffect, useState } from 'react'
import { Loader2, MapPin, RefreshCw, ShieldAlert } from 'lucide-react'
import { analyticsError, fetchSurveillanceSignals, fetchSurveillanceRecipients, fetchTestSurveillanceRecipients, refreshAnalyticsAlerts, reviewSurveillanceSignal, reviewTestSurveillanceSignal } from '../../../services/gis'
import { dateLabel, displayNumber } from './analyticsDisplay'

const actionLabels = { under_review: 'Mark Under Review', verified: 'Verify Signal', dismissed: 'Dismiss Signal', notified: 'Send Health Advisory' }

function SignalReview({ signal, filters, testDatasetId, onUpdated, onPublished, onTestProgress, isTest = false }) {
  const internalValidation = Boolean(signal.evidence?.internal_validation)
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState(false)
  const [reviewStatus, setReviewStatus] = useState(signal.status)
  const [testDecisions, setTestDecisions] = useState(signal.decisions || [])
  const [advisory, setAdvisory] = useState(() => `CHO precautionary advisory for ${signal.barangay}: Reported ${signal.disease} cases were above the preceding six-month baseline for ${dateLabel(signal.period)}. This is a surveillance advisory, not a confirmation of an outbreak. Follow official health guidance from your BHC.`)
  const [recipients, setRecipients] = useState(null)
  const [loadingRecipients, setLoadingRecipients] = useState(false)
  const reviewFilters = Object.fromEntries(Object.entries(filters || {}).filter(([key, value]) => ['end_date', 'months', 'barangay', 'disease_id'].includes(key) && value !== '' && value != null))
  const actions = reviewStatus === 'unusual' ? ['under_review', 'verified', 'dismissed'] : reviewStatus === 'under_review' ? ['verified', 'dismissed'] : []
  const decisions = isTest ? testDecisions : signal.decisions || []
  const published = decisions.some((decision) => decision.decision === 'notified')
  const loadRecipients = async () => {
    setDraft(true)
    setError('')
    if (isTest) {
      setRecipients(null)
      setLoadingRecipients(true)
      try { setRecipients(await fetchTestSurveillanceRecipients(testDatasetId, signal.id, reviewFilters)) }
      catch (failure) { setError(analyticsError(failure, 'Unable to count the demo advisory recipients. Try again.')) }
      finally { setLoadingRecipients(false) }
      return
    }
    setRecipients(null)
    setLoadingRecipients(true)
    try { setRecipients(await fetchSurveillanceRecipients(signal.id)) }
    catch (failure) { setError(analyticsError(failure, 'Unable to count the advisory recipients. Try again.')) }
    finally { setLoadingRecipients(false) }
  }
  const send = async (decision) => {
    const noRecipients = decision === 'notified' && (!recipients || recipients.bhc + recipients.patients === 0)
    if (!notes.trim() || busy || (decision === 'notified' && (!advisory.trim() || loadingRecipients || noRecipients))) return
    setBusy(true)
    setError('')
    try {
      if (isTest) {
        const result = await reviewTestSurveillanceSignal(testDatasetId, reviewFilters, {
          signal_id: signal.id, decision, notes: notes.trim(), ...(decision === 'notified' ? { advisory: advisory.trim() } : {}),
        })
        const nextDecisions = result.decisions || []
        setTestDecisions(nextDecisions)
        setReviewStatus(result.status)
        setNotes('')
        if (decision === 'notified') {
          setDraft(false)
          onPublished?.({ ...(result.recipient_counts || {}), demo: true, barangay: signal.barangay })
        }
        onTestProgress?.(result)
        return
      }
      const result = await reviewSurveillanceSignal(signal.id, { decision, notes, ...(decision === 'notified' ? { advisory: advisory.trim() } : {}) })
      setNotes('')
      setDraft(false)
      if (decision === 'notified') onPublished?.(result.recipient_counts || recipients)
      onUpdated()
    } catch (failure) { setError(analyticsError(failure, 'Unable to save the surveillance decision.')) }
    finally { setBusy(false) }
  }

  return <div className="analytics-row-detail">
    <p>{signal.evidence.method} {isTest ? 'Synthetic observations for testing only.' : internalValidation ? 'Verified for internal validation. Official health advisories require CHO source reports.' : signal.evidence.source_verified ? 'Source observations verified.' : 'GIS source provenance requires review.'}</p>
    <p>Screening threshold: {signal.evidence.screening_threshold.minimum_cases} additional cases and {signal.evidence.screening_threshold.minimum_percent}% above baseline. A zero baseline uses the absolute increase.</p>
    <dl className="analytics-data-grid">
      {signal.evidence.observations.map((row) => <div key={row.month}><dt>{dateLabel(row.month)}</dt><dd>{displayNumber(row.cases)} reported</dd></div>)}
    </dl>
    {isTest && <p className="aw-test-notice"><strong>DEMO RUN</strong> · Review decisions are saved with this imported dataset. Sending the advisory creates in-app notifications for matching BHC and patient accounts; SMS is disabled for this demo flow.</p>}
    {decisions.length > 0 && <ul className="analytics-audit">{decisions.map((row) => <li key={`${row.at}-${row.decision}`}><strong>{actionLabels[row.decision] || row.decision}</strong> · {row.reviewer || 'Staff'} · {new Date(row.at).toLocaleString('en-PH')}<p>{row.notes}</p></li>)}</ul>}
    {reviewStatus === 'verified' && !published && !draft && !internalValidation && <button className="analytics-back-button" type="button" onClick={loadRecipients}>Prepare Health Advisory</button>}
    {draft && <div className="panel-summary">{isTest ? `This demo advisory will create in-app notifications for active accounts registered in ${signal.barangay}.` : `CHO verified an unusual increase in reported ${signal.disease} cases for ${signal.barangay}. This advisory will go only to recipients registered in that barangay.`}</div>}
    {(actions.length > 0 || draft) && <div className={`panel-filter-form${draft ? ' analytics-advisory-form' : ''}`}>
      {draft && <div className="analytics-data-grid analytics-advisory-recipients" aria-live="polite">
        <div><dt>Barangay</dt><dd>{signal.barangay}</dd></div>
        <div><dt>BHC staff</dt><dd>{loadingRecipients ? 'Counting…' : recipients ? displayNumber(recipients.bhc) : 'Unavailable'}</dd></div>
        <div><dt>Active patients</dt><dd>{loadingRecipients ? 'Counting…' : recipients ? displayNumber(recipients.patients) : 'Unavailable'}</dd></div>
      </div>}
      {draft && <><p className="analytics-advisory-guidance">Add the CHO-approved, disease-specific precautions and local guidance recipients should follow. This text appears in the BHC and patient alert popup.</p><label>Health advisory and recommended precautions<textarea value={advisory} onChange={(event) => setAdvisory(event.target.value)} maxLength={2000} rows={4} required /></label></>}
      <label>{draft ? isTest ? 'CHO publication note' : 'Internal CHO publication note' : 'Supporting review notes'}<textarea value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={2000} rows={2} required /></label>
      {(draft ? ['notified'] : actions).map((action) => <button type="button" key={action} onClick={() => send(action)} disabled={busy || !notes.trim() || (draft && (loadingRecipients || !recipients || recipients.bhc + recipients.patients === 0 || !advisory.trim()))}>{busy ? 'Saving…' : isTest && action === 'notified' ? 'Send Demo Advisory' : actionLabels[action]}</button>)}
      {draft && !isTest && <button type="button" onClick={loadRecipients} disabled={loadingRecipients || busy}>{loadingRecipients ? 'Counting recipients…' : 'Refresh recipient count'}</button>}
      {draft && recipients && recipients.bhc + recipients.patients === 0 && <p role="alert" className="patient-alert">No active BHC staff or patient accounts are registered in this barangay.</p>}
      {draft && <button type="button" onClick={() => setDraft(false)} disabled={busy}>Cancel</button>}
    </div>}
    {error && <p role="alert" className="patient-alert">{error}</p>}
  </div>
}

function formatChange(evidence) {
  if (evidence.change_percent === null) return `${displayNumber(evidence.change)} cases · zero baseline`
  return `${evidence.change_percent > 0 ? "+" : ""}${displayNumber(evidence.change_percent)}%`
}

export default function SurveillanceReviewQueue({ filters, onOpenMap }) {
  const showSuccessToast = useSuccessToast()
  const [data, setData] = useState(null)
  const [revision, setRevision] = useState(0)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [openSignal, setOpenSignal] = useState('')
  const [testProgress, setTestProgress] = useState({})
  const isTest = Boolean(filters.test_dataset_id)
  const scopeKey = JSON.stringify(filters)
  useEffect(() => {
    let active = true
    fetchSurveillanceSignals(JSON.parse(scopeKey)).then((result) => { if (active) setData(result) }).catch((failure) => { if (active) setError(analyticsError(failure, 'Unable to load surveillance signals.')) }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [scopeKey, revision])
  const reload = () => { setLoading(true); setError(''); setData(null); setRevision((value) => value + 1) }
  const refresh = async () => {
    if (isTest) { reload(); return }
    setRefreshing(true)
    setError('')
    try {
      const result = await refreshAnalyticsAlerts()
      if (result.gis_status === 'unavailable') setMessage('GIS unavailable. Disease screening was skipped.')
      else {
        setMessage('')
        showSuccessToast(`Screening completed. ${result.new_disease_signals} new disease signals.`)
      }
      reload()
    } catch (failure) { setError(analyticsError(failure, 'Unable to refresh surveillance alerts.')) }
    finally { setRefreshing(false) }
  }
  const rows = (data?.signals || []).filter((row) => row.id)
  return <article className="aw-card">
    <header className="aw-card-header"><div><span className="aw-overline">Review and respond</span><h2>Disease signal review queue</h2><p>Review the evidence, record a CHO decision, then prepare an advisory for the affected BHCs.</p></div><button type="button" className="aw-button" onClick={refresh} disabled={loading || refreshing}><RefreshCw size={15} />{isTest ? 'Refresh test signals' : 'Refresh alerts'}</button></header>
    {loading && <p className="aw-feedback" role="status"><Loader2 className="cho-map-spin" size={16} />Loading surveillance signals…</p>}
    {error && <p role="alert" className="patient-alert">{error}</p>}
    {message && <p role="status" className="aw-feedback">{message}</p>}
    {!loading && !rows.length && <div className="aw-empty-state"><ShieldAlert size={28} /><h3>No saved signals in this period</h3><p>A complete historical baseline is needed to screen an observed change.</p></div>}
    {rows.length > 0 && <div className="analytics-table-scroll" tabIndex={0} role="region" aria-label="Surveillance review queue"><table className="aw-table aw-signal-table"><thead><tr>{['Disease / area', 'Latest cases', 'Baseline', 'Change', 'Status', 'Action'].map((title) => <th scope="col" key={title}>{title}</th>)}</tr></thead><tbody>{rows.flatMap((row) => {
      const progress = isTest ? testProgress[row.id] : null
      const displayed = progress ? { ...row, status: progress.status, status_label: progress.status_label, decisions: progress.decisions } : row
      return [
        <tr key={displayed.id}><td><strong>{displayed.disease}</strong><small>{displayed.barangay} · {dateLabel(displayed.period)}</small></td><td>{displayNumber(displayed.evidence.cases)}</td><td>{displayNumber(displayed.evidence.baseline)}</td><td>{formatChange(displayed.evidence)}</td><td><StatusBadge status={displayed.status}>{displayed.status_label}</StatusBadge></td><td><button type="button" className="aw-button aw-button-small" aria-expanded={openSignal === displayed.id} onClick={() => setOpenSignal(openSignal === displayed.id ? '' : displayed.id)}>{openSignal === displayed.id ? 'Close evidence' : 'Review signal'}</button></td></tr>,
        ...(openSignal === displayed.id ? [<tr key={`details-${displayed.id}`}><td colSpan={6}><SignalReview signal={displayed} filters={filters} testDatasetId={filters.test_dataset_id} onUpdated={reload} onTestProgress={(next) => setTestProgress((current) => ({ ...current, [displayed.id]: next }))} onPublished={(counts) => showSuccessToast(counts.demo ? `Demo advisory saved and in-app notifications created for ${displayNumber(counts.bhc)} BHC staff and ${displayNumber(counts.patients)} patients in ${row.barangay}. SMS was not queued.` : `Health advisory sent to ${displayNumber(counts.bhc)} BHC staff and ${displayNumber(counts.patients)} active patients in ${row.barangay}.`)} isTest={isTest} />{!isTest && onOpenMap && <button className="aw-button" type="button" onClick={() => onOpenMap({ barangay: row.barangay, diseaseId: String(row.disease_id) })}><MapPin size={15} />Open area on map</button>}</td></tr>] : []),
      ]
    })}</tbody></table></div>}
    <p className="aw-history-note">A surveillance signal is for CHO review and does not confirm an outbreak. BHC advisories require an explicit verified decision.</p>
  </article>
}
