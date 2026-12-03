export default function BHCListHeader({ columns, decorative = false }) {
  return (
    <div className="bhc-list-column-header" role={decorative ? undefined : 'row'} aria-hidden={decorative || undefined}>
      {columns.map((label) => <span key={label} role={decorative ? undefined : 'columnheader'}>{label}</span>)}
    </div>
  )
}
