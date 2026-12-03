import { UserRound } from 'lucide-react'

export default function CHOStaffCard({ title, subtitle, fields, icon: Icon = UserRound, children, preserveTitleCase = false }) {
  return (
    <article className="cho-staff-card">
      <div className="cho-staff-card-identity">
        <span className="cho-staff-card-icon"><Icon size={19} aria-hidden="true" /></span>
        <div><h3 data-preserve-case={preserveTitleCase ? '' : undefined}>{title}</h3>{subtitle && <p>{subtitle}</p>}</div>
      </div>
      <dl>
        {fields.map(([label, value]) => (
          <div key={label}><dt>{label}</dt><dd data-preserve-case={/email|username|password/i.test(label) ? '' : undefined}>{value || '—'}</dd></div>
        ))}
      </dl>
      {children && <div className="cho-staff-card-actions">{children}</div>}
    </article>
  )
}
