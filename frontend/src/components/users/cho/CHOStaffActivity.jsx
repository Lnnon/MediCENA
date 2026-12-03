import { useEffect, useMemo, useRef, useState } from 'react'
import { Activity, FilePlus2, LoaderCircle, Pencil, RotateCcw, Search, ShieldCheck, Trash2, UserRound } from 'lucide-react'
import { fetchStaffActivities } from '../../../services/users'
import { getUserDisplayName } from '../../../services/authUser'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import BHCListHeader from '../bhc/BHCListHeader'
import pollWhileVisible from '../shared/pollWhileVisible'
import './CHOStaffActivity.css'

const roleLabels = { cho: 'CHO Administrator', opd: 'OPD Personnel', bhc: 'BHC Worker', pharmacist: 'Pharmacist', doctor: 'Doctor', patient: 'Patient' }
const actionIcons = { created: FilePlus2, updated: Pencil, deleted: Trash2, verified: ShieldCheck }
const emptyFilters = { role: '', action: '', date: '' }
const dateOptions = { timeZone: 'Asia/Manila' }
const dateFormatter = new Intl.DateTimeFormat('en-PH', { ...dateOptions, month: 'short', day: 'numeric', year: 'numeric' })
const timeFormatter = new Intl.DateTimeFormat('en-PH', { ...dateOptions, hour: 'numeric', minute: '2-digit' })
const filterDateFormatter = new Intl.DateTimeFormat('sv-SE', dateOptions)
const formatLabel = (value) => String(value || '').replace(/[_-]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())

function formatRecordedAt(value) {
  if (!value) return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return { date: dateFormatter.format(date), time: timeFormatter.format(date), filterDate: filterDateFormatter.format(date) }
}

function CHOStaffActivity() {
  const [activities, setActivities] = useState([])
  const [search, setSearch] = useState('')
  const [filters, setFilters] = useState(emptyFilters)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const results = useRef(null)

  useEffect(() => {
    let active = true
    const stopPolling = pollWhileVisible(async () => {
      try {
        const result = await fetchStaffActivities()
        if (active) {
          setActivities(result)
          setError('')
        }
      } catch {
        if (active) setError('Unable to refresh personnel activity. Retrying automatically.')
      } finally {
        if (active) setLoading(false)
      }
    }, 15000)
    return () => { active = false; stopPolling() }
  }, [])

  const entries = useMemo(() => activities.map((item) => ({
    ...item,
    personnelName: item.actor_detail ? getUserDisplayName(item.actor_detail) : 'Deleted account',
    roleLabel: roleLabels[item.actor_detail?.role] || formatLabel(item.actor_detail?.role),
    recordedAt: formatRecordedAt(item.created_at),
  })), [activities])
  const roles = [...new Set(entries.map((item) => item.actor_detail?.role).filter(Boolean))].sort()
  const actions = [...new Set(entries.map((item) => item.action).filter(Boolean))].sort()
  const searchText = search.trim().toLowerCase()
  const rows = entries.filter((item) => (
    [item.personnelName, item.actor_detail?.username, item.actor_detail?.role, item.roleLabel, item.action, item.resource, item.object_id]
      .some((value) => String(value ?? '').toLowerCase().includes(searchText))
    && (!filters.role || item.actor_detail?.role === filters.role)
    && (!filters.action || item.action === filters.action)
    && (!filters.date || item.recordedAt?.filterDate === filters.date)
  ))
  const hasFilters = Boolean(filters.role || filters.action || filters.date)
  const scrollToStart = () => { if (results.current) results.current.scrollTop = 0 }
  const updateFilter = (field, value) => {
    setFilters((current) => ({ ...current, [field]: value }))
    scrollToStart()
  }
  const clearFilters = () => {
    setSearch('')
    setFilters(emptyFilters)
    scrollToStart()
  }

  return <section className="cho-staff-page cho-personnel-activity">
    <div className="cho-page-heading"><div><span>CHO Administration</span><h1>Personnel Activity</h1><p>Review the latest 500 record changes across OPD, pharmacy, BHC, and clinical workflows.</p></div></div>
    <BHCFilterToolbar placeholder="Search personnel, activity, or record…" searchLabel="Search personnel activity"
      value={search} onSearch={(value) => { setSearch(value); scrollToStart() }} active={hasFilters}>
      <label>Role
        <select value={filters.role} onChange={(event) => updateFilter('role', event.target.value)}>
          <option value="">All roles</option>
          {roles.map((role) => <option key={role} value={role}>{roleLabels[role] || formatLabel(role)}</option>)}
        </select>
      </label>
      <label>Action
        <select value={filters.action} onChange={(event) => updateFilter('action', event.target.value)}>
          <option value="">All actions</option>
          {actions.map((action) => <option key={action} value={action}>{formatLabel(action)}</option>)}
        </select>
      </label>
      <label>Date
        <input type="date" value={filters.date} onChange={(event) => updateFilter('date', event.target.value)} />
      </label>
      <button type="button" onClick={clearFilters}><RotateCcw size={15} aria-hidden="true" />Reset Filters</button>
    </BHCFilterToolbar>
    {error && <p className="patient-alert" role="alert">{error}</p>}
    <div ref={results} className="cho-staff-scroll cho-activity-scroll" role="region" tabIndex={0} aria-label="Activity log" aria-busy={loading}>
      {loading ? (
        <div className="cho-activity-empty" role="status"><LoaderCircle size={25} className="cho-activity-loading" aria-hidden="true" /><p>Loading personnel activity…</p></div>
      ) : rows.length ? (
        <div className="cho-activity-table" role="table" aria-label="Personnel activity records">
          <BHCListHeader columns={['Personnel', 'Action', 'Record', 'Date & Time']} />
          {rows.map((item) => {
            const ActionIcon = actionIcons[item.action] || Activity
            return <article className="cho-activity-row" key={item.id} role="row">
              <div className="cho-activity-personnel" role="cell">
                <span className="cho-activity-avatar" aria-hidden="true"><UserRound size={19} /></span>
                <div>
                  <strong>{item.personnelName}</strong>
                  <p>{item.actor_detail?.username && <span data-preserve-case>{item.actor_detail.username}</span>}{item.actor_detail?.username && item.roleLabel && ' · '}{item.roleLabel}</p>
                </div>
              </div>
              <div className="cho-activity-action-cell" role="cell">
                <span className="cho-activity-action" data-action={item.action}><ActionIcon size={14} aria-hidden="true" />{formatLabel(item.action) || 'Recorded'}</span>
              </div>
              <div className="cho-activity-record" role="cell">
                <span className="cho-activity-mobile-label">Record</span>
                <strong>{formatLabel(item.resource) || 'Record'}</strong>
                {item.object_id != null && <small>Record #{item.object_id}</small>}
              </div>
              <div className="cho-activity-time" role="cell">
                <span className="cho-activity-mobile-label">Date &amp; Time</span>
                {item.recordedAt ? <time dateTime={item.created_at}><span>{item.recordedAt.date}</span><small>{item.recordedAt.time}</small></time> : 'Not recorded'}
              </div>
            </article>
          })}
        </div>
      ) : !error && (
        <div className="cho-activity-empty" role="status">
          {searchText || hasFilters ? <Search size={25} aria-hidden="true" /> : <Activity size={25} aria-hidden="true" />}
          <h2>{searchText || hasFilters ? 'No matching activities' : 'No recorded activity yet'}</h2>
          <p>{searchText || hasFilters ? 'Try another search or reset your filters.' : 'New personnel activity will appear here.'}</p>
          {(searchText || hasFilters) && <button className="cho-staff-button" type="button" onClick={clearFilters}>Clear Filters</button>}
        </div>
      )}
    </div>
  </section>
}
export default CHOStaffActivity
