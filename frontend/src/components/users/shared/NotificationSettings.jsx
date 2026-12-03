import { useSuccessToast } from './appToast'
import { useEffect, useState } from 'react'
import { getApiErrorMessage } from '../../../services/apiErrors'
import { getStoredUser } from '../../../services/authUser'
import { fetchDeliveryLogs, fetchNotificationPreferences, saveNotificationPreferences, sendAnnouncement } from '../../../services/notifications'
import './PanelEnhancements.css'

const smsCategories = ['referral', 'medicine', 'patient', 'system']
const recipientRoles = [
  ['cho', 'CHO'], ['opd', 'OPD'], ['pharmacist', 'Pharmacist'],
  ['bhc', 'BHC'], ['doctor', 'Doctor'], ['patient', 'Patient'],
]

function NotificationSettings() {
  const showSuccessToast = useSuccessToast()
  const [preference, setPreference] = useState(null)
  const [logs, setLogs] = useState([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const isCho = getStoredUser()?.role === 'cho'

  useEffect(() => {
    let active = true
    Promise.all([fetchNotificationPreferences(), fetchDeliveryLogs()])
      .then(([prefs, deliveries]) => {
        if (active) {
          setPreference(prefs)
          setLogs(deliveries)
        }
      })
      .catch(() => {
        if (active) setError('Unable to load notification preferences or delivery history.')
      })
    return () => { active = false }
  }, [])

  const save = async (event) => {
    event.preventDefault()
    setSaving(true)
    try {
      const { sms_enabled, phone_number, categories } = preference
      setPreference(await saveNotificationPreferences({ sms_enabled, phone_number, categories }))
      setError('')
      showSuccessToast('Notification preferences saved.')
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Unable to save preferences. Check your phone number.'))
    } finally {
      setSaving(false)
    }
  }

  const refreshHistory = async () => {
    try {
      setLogs(await fetchDeliveryLogs())
      setError('')
    } catch {
      setError('Unable to refresh SMS delivery history.')
    }
  }

  return (
    <div className="notification-settings">
      {error && <p className="patient-alert" role="alert">{error}</p>}
      <section>
        <h3>SMS Preferences</h3>
        <p>SMS is optional and uses a generic account-update message without health details.</p>
        {preference ? (
          <form className="mc-modal-form panel-filter-form" onSubmit={save}>
            <label className="full">Mobile number
              <input type="tel" autoComplete="tel" placeholder="+639XXXXXXXXX" value={preference.phone_number}
                onChange={(event) => setPreference((current) => ({ ...current, phone_number: event.target.value }))} />
            </label>
            <label className="checkbox-label full">
              <input type="checkbox" checked={preference.sms_enabled}
                onChange={(event) => setPreference((current) => ({ ...current, sms_enabled: event.target.checked }))} />
              I consent to SMS account-update alerts at this mobile number.
            </label>
            <fieldset className="notification-checkbox-group full">
              <legend>SMS categories</legend>
              {smsCategories.map((category) => (
                <label className="checkbox-label" key={category}>
                  <input type="checkbox" checked={preference.categories.includes(category)} onChange={(event) => {
                    const checked = event.target.checked
                    setPreference((current) => ({
                      ...current, categories: checked ? [...current.categories, category] : current.categories.filter((item) => item !== category),
                    }))
                  }} />
                  {category}
                </label>
              ))}
            </fieldset>
            <p className="full">{preference.sms_configured ? 'SMS gateway configured. Delivery depends on provider and recipient availability.' : 'SMS gateway is not configured. Use in-app notifications.'}</p>
            <footer className="full mc-modal-actions"><button className="mc-modal-button mc-modal-primary" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save Preferences'}</button></footer>
          </form>
        ) : !error && <p role="status">Loading preferences…</p>}
      </section>
      {preference && (
        <section>
          <div className="notification-history-heading">
            <h3>{isCho ? 'SMS Delivery Log' : 'Your SMS Delivery History'}</h3>
            <button className="notification-button" type="button" onClick={refreshHistory}>Refresh Delivery History</button>
          </div>
          <p>Delivered appears after the SMS provider confirms delivery.</p>
          {logs.length ? (
            <div className="cho-medicine-request-table-wrap notification-history-table">
              <table className="cho-medicine-request-table">
                <thead><tr>{isCho && <th>Recipient</th>}<th>Status</th><th>Attempts</th><th>Error / Reason</th><th>Updated</th></tr></thead>
                <tbody>
                  {logs.map((item) => (
                    <tr key={item.id}>
                      {isCho && <td>{item.recipient}</td>}
                      <td>{item.status.replaceAll('_', ' ')}</td><td>{item.attempts}</td><td>{item.error_code || '—'}</td>
                      <td>{new Date(item.updated_at).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p>No SMS delivery attempts recorded yet.</p>}
        </section>
      )}
    </div>
  )
}

export function SystemAnnouncementForm() {
  const showSuccessToast = useSuccessToast()
  const [error, setError] = useState('')
  const [publishing, setPublishing] = useState(false)

  const publish = async (event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setPublishing(true)
    setError('')
    try {
      const result = await sendAnnouncement({ title: form.get('title'), message: form.get('message'), roles: form.getAll('roles') })
      showSuccessToast(`${result.recipient_count} recipient(s). ${result.detail}`)
    } catch (failure) {
      setError(getApiErrorMessage(failure, 'Unable to publish the announcement. Try again.'))
    } finally {
      setPublishing(false)
    }
  }

  return (
    <form className="mc-modal-form panel-filter-form notification-announcement-form" onSubmit={publish}>
      <label className="full">Title<input name="title" maxLength={160} required /></label>
      <label className="full">Announcement
        <textarea name="message" maxLength={2000} rows={4} required placeholder="Maintenance, system changes, or relevant announcements" />
      </label>
      <fieldset className="notification-checkbox-group full">
        <legend>Recipient roles</legend>
        {recipientRoles.map(([value, label]) => (
          <label key={value} className="checkbox-label"><input type="checkbox" name="roles" value={value} defaultChecked />{label}</label>
        ))}
      </fieldset>
      {error && <p className="full patient-alert" role="alert">{error}</p>}
      <footer className="full mc-modal-actions"><button className="mc-modal-button mc-modal-primary" type="submit" disabled={publishing}>{publishing ? 'Publishing…' : 'Publish Announcement'}</button></footer>
    </form>
  )
}

export default NotificationSettings
