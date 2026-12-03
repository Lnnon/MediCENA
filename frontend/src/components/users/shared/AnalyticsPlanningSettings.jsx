import { useSuccessToast } from './appToast'
import { useState } from 'react'
import { analyticsError, fetchPlanningPolicy, updatePlanningPolicy } from '../../../services/gis'
import { dateLabel } from './analyticsDisplay'

const fields = [
  ['observation_days', 'Consumption observation (days)', 1, 1096],
  ['lead_time_days', 'Supply lead time (days)', 1, 180],
  ['target_coverage_days', 'Target stock coverage (days)', 1, 180],
  ['safety_stock_units', 'Safety stock (inventory units)', 0, 1000000],
  ['low_days', 'Low stock threshold (days)', 1, 180],
  ['critical_days', 'Critical stock threshold (days)', 1, 180],
]

export default function AnalyticsPlanningSettings({ onSaved }) {
  const showSuccessToast = useSuccessToast()
  const [policy, setPolicy] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const load = async (event) => {
    if (!event.currentTarget.open) return
    setBusy(true)
    setError('')
    try { setPolicy(await fetchPlanningPolicy()) }
    catch (failure) { setError(analyticsError(failure, 'Unable to load planning settings.')) }
    finally { setBusy(false) }
  }
  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const saved = await updatePlanningPolicy({
        ...policy.values, revision: policy.revision,
        reason: new FormData(event.currentTarget).get('reason'),
      })
      setPolicy(saved)
      showSuccessToast('Planning settings saved.')
      setMessage('Refresh alerts to update saved stock recommendations.')
      onSaved?.()
    } catch (failure) { setError(analyticsError(failure, 'Unable to save planning settings.')) }
    finally { setBusy(false) }
  }
  return <details className="analytics-forecast-notes" onToggle={load}>
    <summary>Inventory planning settings</summary>
    {busy && <p role="status">Loading planning settings…</p>}
    {policy && <form className="panel-filter-form analytics-policy-form" onSubmit={submit}>
      {fields.map(([key, label, minimum, maximum]) => <label key={key}>{label}<input type="number" min={minimum} max={maximum} step="1" required value={policy.values[key]} onChange={(event) => setPolicy({ ...policy, values: { ...policy.values, [key]: event.target.value } })} /></label>)}
      <label className="analytics-policy-reason">Reason for change<input name="reason" required maxLength={500} /></label>
      <button className="analytics-primary-action" type="submit" disabled={busy}>Save Planning Settings</button>
      {policy.reviewer && <p>Last reviewed by {policy.reviewer} · {dateLabel(policy.reviewed_at)}</p>}
    </form>}
    {error && <p role="alert" className="patient-alert">{error}</p>}
    {message && <p role="status">{message}</p>}
  </details>
}
