import { CircleAlert, CircleCheck, CircleMinus, CircleX } from 'lucide-react'
import './StatusBadge.css'

const statusGroups = {
  active: [
    'accepted', 'active', 'adequate', 'admitted', 'approved', 'arrived', 'assigned', 'available', 'clear', 'dispatched',
    'in consultation', 'in progress', 'in stock', 'new', 'on duty', 'on process', 'online', 'open', 'ready',
    'ready to get', 'requested', 'seen', 'under review', 'walk in',
  ],
  complete: [
    'complete', 'completed', 'delivered', 'dispensed', 'done', 'fulfilled', 'notified', 'published', 'receipt confirmed',
    'received', 'received at cho pharmacy', 'recorded', 'released', 'resolved', 'verified',
  ],
  warning: [
    'check expiry', 'expiring', 'expiring soon', 'low', 'low stock', 'medium', 'missing report', 'needs review',
    'partial month', 'review needed', 'unassigned', 'unusual', 'unverified', 'warning',
  ],
  blocked: [
    'canceled', 'cancelled', 'closed unsuccessful', 'critical', 'critical stock', 'declined', 'declined / cancelled',
    'denied', 'expired', 'failed', 'high', 'insufficient stock', 'not available', 'not available at bhc',
    'out of stock', 'rejected', 'rejected / cancelled', 'revoked', 'unavailable',
  ],
}

const statusTones = new Map(Object.entries(statusGroups).flatMap(([tone, labels]) => labels.map((label) => [label, tone])))
const statusIcons = { active: CircleCheck, complete: CircleCheck, warning: CircleAlert, blocked: CircleX, neutral: CircleMinus }

function statusTone(value) {
  const label = String(value ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ')
  return statusTones.get(label) || (/^(pending|awaiting|referred)(\s|$)/.test(label) ? 'active' : undefined)
}

export default function StatusBadge({ status, children, as: Element = 'span', ...props }) {
  const label = children ?? status
  if (label == null || label === '') return null

  const tone = statusTone(label) || statusTone(status) || 'neutral'
  const Icon = statusIcons[tone]
  return (
    <Element {...props} className="app-status-badge" data-tone={tone}>
      <Icon aria-hidden="true" focusable="false" />
      <span className="app-status-badge-label">{label}</span>
    </Element>
  )
}
