import '../cho/CHOReferralLayout.css'
import '../cho/CHOMedicineLayout.css'

export function MedicineCardText({ value, detail, emphasized = false }) {
  return (
    <div className="cho-medicine-card-text">
      {emphasized ? <strong title={value}>{value}</strong> : <span title={value}>{value}</span>}
      {detail != null && <small title={detail}>{detail}</small>}
    </div>
  )
}

export function MedicineCardIdentity({ icon: Icon, value, detail }) {
  return (
    <div className="cho-medicine-card-identity">
      <div className="track-chart-avatar" aria-hidden="true"><Icon /></div>
      <MedicineCardText value={value} detail={detail} emphasized />
    </div>
  )
}

export default function MedicineCardList({ title, columns, rows, listRef, loading = false, children }) {
  return (
    <section ref={listRef} className="cho-medicine-register bhc-scroll-cards" aria-label={`${title} results`} tabIndex={0}>
      <div className="cho-medicine-card-grid" role="table" aria-label={title} aria-busy={loading}>
        <div className="cho-medicine-column-header" role="row">
          {columns.map(({ label }) => <span key={label} role="columnheader">{label}</span>)}
        </div>
        {rows.map((item) => (
          <div className="cho-medicine-card" key={item.id} role="row">
            {columns.map(({ label, render }) => (
              <div className="cho-medicine-card-cell" key={label} role="cell">{render(item)}</div>
            ))}
          </div>
        ))}
      </div>
      {children}
    </section>
  )
}
