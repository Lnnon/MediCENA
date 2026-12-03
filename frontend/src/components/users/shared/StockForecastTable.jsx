import { useSuccessToast } from './appToast'
import StatusBadge from './StatusBadge'
import { Fragment, useState } from 'react'
import { Ellipsis } from 'lucide-react'
import { analyticsError, requestRecommendedStock, reviewStockRecommendation } from '../../../services/gis'

import { dateLabel, displayNumber, riskLabel, stockKey } from './analyticsDisplay'
import { buildStockForecastReport } from '../../../services/reportData'
import ReportExportButton from './ReportExportButton'

export function StockExportButton({ rows, forecastPeriod, disabled = false }) {
  return <ReportExportButton report={buildStockForecastReport(rows, forecastPeriod)} disabled={disabled} />
}

function StockBadge({ risk }) {
  return <StatusBadge status={risk}>{riskLabel[risk] || risk}</StatusBadge>
}

function StockForecastDetails({ row, role, onInventory, onUpdated, onSupplyRequests }) {
  const showSuccessToast = useSuccessToast()
  const [notes, setNotes] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const requestSupply = async () => {
    if (busy) return
    setBusy(true)
    setMessage('')
    try {
      await requestRecommendedStock(row.review_id)
      showSuccessToast('Supply request submitted for pharmacist processing.')
      onUpdated?.()
    } catch (error) { setMessage(analyticsError(error, 'Unable to submit the supply request.')) }
    finally { setBusy(false) }
  }
  const review = async (decision) => {
    if (!notes.trim() || busy) return
    setBusy(true)
    setMessage('')
    try {
      await reviewStockRecommendation(row.review_id, { decision, notes, quantity: row.review_quantity })
      setNotes('')
      showSuccessToast('Pharmacist decision recorded.')
      onUpdated?.()
    } catch (error) {
      setMessage(analyticsError(error, 'Unable to record the review.'))
    } finally {
      setBusy(false)
    }
  }
  return <div className="analytics-row-detail">
    <strong>{row.medicine} · {[row.dosage, row.medicine_type].filter(Boolean).join(' ') || 'Formulation unavailable'}</strong>
    <p>Stock as of {dateLabel(row.stock_as_of)}. {row.consumption_forecast.reason}</p>
    {row.allocation_reason && <p>{row.allocation_reason}</p>}
    <dl className="analytics-data-grid">
      {[
        ['Reorder point', row.reorder_point], ['Reserved for pickup', row.reserved_stock],
        ['Confirmed in transit', row.confirmed_in_transit_units], ['Overdue arrivals', row.overdue_transfer_units],
        ['Unconfirmed incoming', row.pending_transfer_units],
        ['Expired stock', row.expired_stock], ['Stock without expiry', row.unknown_expiry_stock],
        ['Unused before expiry (projected)', row.expiring_unused_stock], ['Net stock for target coverage', row.net_available_stock],
      ].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{displayNumber(value)}</dd></div>)}
    </dl>
    <p>Expected shortage date · {row.shortage_date ? dateLabel(row.shortage_date) : row.shortage_status === 'none_projected' ? 'No shortage projected within this forecast period' : 'Unavailable for the selected history or cutoff'}</p>
    {!!row.lots.length && <details><summary>Inventory lots</summary><ul>{row.lots.map((lot) => <li key={lot.id}>{lot.batch || 'Batch unrecorded'} · {displayNumber(lot.quantity)} units · Expires {dateLabel(lot.expires)} · {lot.usable ? 'Usable' : 'Excluded from usable stock'}</li>)}</ul></details>}
    {row.review_id && <p>Saved proposal: {displayNumber(row.review_quantity)} units · {row.review_label}{row.reviewed_at ? ` · ${dateLabel(row.reviewed_at)}` : ''}</p>}
    {row.review_notes && <p>{row.review_notes}</p>}
    {!!row.replenishment_requests?.length && <div className="analytics-linked-requests">
      <strong>Replenishment progress</strong>
      <ul>{row.replenishment_requests.map((request) => <li key={request.id}>REQ-{request.id} · {request.quantity} units · <StatusBadge status={request.status_label} /></li>)}</ul>
      {onSupplyRequests && <button className="analytics-outline-action" type="button" onClick={onSupplyRequests}>Open Supply Requests</button>}
    </div>}
    {role === 'bhc' && row.review_status === 'verified' && !row.alert_resolved && !row.review_requests_submitted && <button className="analytics-primary-action" type="button" onClick={requestSupply} disabled={busy}>Request Recommended Supply</button>}
    {role === 'pharmacist' && row.review_status === 'pending' && !row.alert_resolved && <form className="panel-filter-form" onSubmit={(event) => { event.preventDefault(); review('verified') }}>
      <label>Pharmacist notes<input value={notes} onChange={(event) => setNotes(event.target.value)} required maxLength={2000} /></label>
      <button type="submit" disabled={busy || !notes.trim()}>Verify Recommendation</button>
      <button type="button" disabled={busy || !notes.trim()} onClick={() => review('dismissed')}>Dismiss</button>
    </form>}
    {message && <p role="alert">{message}</p>}
    {onInventory && <button className="analytics-back-button" type="button" onClick={onInventory}>Open Medicine Inventory</button>}
  </div>
}

export default function StockForecastTable({ rows, role, onInventory, onUpdated, onSupplyRequests, forecastPeriod }) {
  const [open, setOpen] = useState('')
  if (!rows.length) return <p className="panel-notice">No inventory or dispensing records match the selected filters.</p>
  return <div className="analytics-table-scroll analytics-reference-table-wrap" tabIndex={0} role="region" aria-label="Medicine stock forecasts">
    <table className="analytics-reference-table analytics-stock-table">
      <thead><tr>
        {['BHC / Facility', 'Medicine', 'Strength / Form', 'Usable Stock', 'Avg. Daily Use', 'Days of Supply'].map((title) => <th scope="col" key={title}>{title}</th>)}
        <th scope="col">Forecast Demand{forecastPeriod && <small>{forecastPeriod}</small>}</th>
        {['Suggested Restock', 'Stock Status', 'Pharmacist Review'].map((title) => <th scope="col" key={title}>{title}</th>)}
        <th scope="col" aria-label="Actions" />
      </tr></thead>
      <tbody>
        {rows.map((row) => {
          const key = stockKey(row)
          const action = open === key ? 'Close Details' : row.review_id && role === 'pharmacist' ? 'Review Recommendation' : 'View Stock Details'
          const toggle = () => setOpen(open === key ? '' : key)
          return <Fragment key={key}>
            <tr>
              <td><strong>{row.facility}</strong></td><td>{row.medicine}</td><td>{[row.dosage, row.medicine_type].filter(Boolean).join(' · ') || '—'}</td>
              <td>{displayNumber(row.usable_stock)}{row.usable_stock != null && ' units'}</td>
              <td>{displayNumber(row.average_daily_usage)}{row.average_daily_usage != null && ' units/day'}</td>
              <td>{row.days_of_supply == null ? '—' : displayNumber(row.days_of_supply) + ' days'}</td>
              <td>{displayNumber(row.forecast_total_units)}{row.forecast_total_units != null && ' units'}</td>
              <td>{displayNumber(row.suggested_restock)}{row.suggested_restock != null && ' units'}</td>
              <td><StockBadge risk={row.stock_risk} /></td>
              <td>{row.review_status || row.suggested_restock ? <StatusBadge as="button" type="button" status={row.review_status || 'Review needed'} onClick={toggle} aria-expanded={open === key}>{row.review_label}</StatusBadge> : '—'}</td>
              <td><button aria-expanded={open === key} aria-label={action + ' for ' + row.medicine + ' at ' + row.facility} title={action} type="button" className="analytics-row-action" onClick={toggle}><Ellipsis size={18} aria-hidden="true" /></button></td>
            </tr>
            {open === key && <tr><td colSpan={11}><StockForecastDetails row={row} role={role} onInventory={onInventory} onUpdated={onUpdated} onSupplyRequests={onSupplyRequests} /></td></tr>}
          </Fragment>
        })}
      </tbody>
    </table>
  </div>
}
