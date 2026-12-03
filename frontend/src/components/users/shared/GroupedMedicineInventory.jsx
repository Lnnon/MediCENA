import { useEffect, useId, useRef, useState } from 'react'
import { ChevronDown, ClipboardCheck, Edit, Pill, Send } from 'lucide-react'
import { daysUntilExpiry, inventoryToday, lotStockStatus } from '../../../services/medicineStockLots'
import MedicineLotCheckDialog from './MedicineLotCheckDialog'
import StatusBadge from './StatusBadge'
import './GroupedMedicineInventory.css'

export default function GroupedMedicineInventory({ groups, stockLots, listRef, initialLotId, loaded, lowStockLimit,
  onEdit, onLotSaved, onRequest, onDistribute, isSelected, onSelect, renderFormulation }) {
  const titleId = useId()
  const [expanded, setExpanded] = useState({})
  const [checkedLotId, setCheckedLotId] = useState(initialLotId || null)
  const highlighted = useRef(null)
  const targetKey = groups.find((group) => group.lots.some((lot) => String(lot.backendId) === String(initialLotId)))?.key
  const checkedLot = stockLots.find((lot) => String(lot.backendId) === String(checkedLotId))
  const today = inventoryToday()

  useEffect(() => {
    if (targetKey) highlighted.current?.scrollIntoView({ block: 'nearest' })
  }, [targetKey])

  return (
    <section ref={listRef} className="cho-medicine-register bhc-scroll-cards grouped-inventory-register" aria-label="Medicine inventory" tabIndex={0}>
      {initialLotId && loaded && !targetKey && <p className="patient-alert" role="status">This lot is no longer visible in your inventory.</p>}
      {groups.length > 0 ? <div className="grouped-inventory-table" role="table" aria-label="Medicine stock by formulation">
        <div className="grouped-inventory-columns grouped-inventory-heading" role="row">
          {['Medicine', 'Usable Stock', 'Nearest Expiry', 'Lots', 'Actions'].map((label) => <span role="columnheader" key={label}>{label}</span>)}
        </div>
        {groups.map((group) => {
          const { medicine, lots, stocks, expiry, key } = group
          const isOpen = expanded[key] ?? key === targetKey
          const summaryStatus = !stocks ? 'Out of Stock' : stocks < lowStockLimit ? 'Low Stock' : 'In Stock'
          const days = daysUntilExpiry(expiry, today)
          const lotsId = `${titleId}-${medicine.backendId}`
          const description = [medicine.type, medicine.dosage].filter(Boolean).join(' · ')
          return <div className="grouped-inventory-group" role="rowgroup" key={key} ref={key === targetKey ? highlighted : undefined}>
            <div className="grouped-inventory-columns grouped-inventory-row" role="row">
              <div className="grouped-inventory-identity" role="cell">
                {onSelect ? <input type="checkbox" aria-label={`Select ${medicine.name} ${description}`}
                  checked={isSelected(group)} onChange={() => onSelect(group)} /> : <Pill size={18} aria-hidden="true" />}
                <div><strong>{medicine.name}</strong><small>{medicine.category}</small>
                  {renderFormulation ? renderFormulation(medicine) : <small>{description}</small>}</div>
              </div>
              <div className="grouped-inventory-stock" role="cell"><strong>{stocks.toLocaleString('en-PH')} units</strong><StatusBadge status={summaryStatus} /></div>
              <div className="grouped-inventory-expiry" role="cell">
                <small>Nearest expiry</small>
                {expiry ? <time dateTime={expiry}>{expiry}</time> : '—'}
                {days !== null && days <= 30 && <StatusBadge status="Expiring Soon" />}
              </div>
              <div className="grouped-inventory-lot-count" role="cell">{lots.length} {lots.length === 1 ? 'lot' : 'lots'}</div>
              <div className="grouped-inventory-actions" role="cell">
                <button type="button" className="grouped-inventory-button" aria-expanded={isOpen} aria-controls={lotsId}
                  onClick={() => setExpanded((current) => ({ ...current, [key]: !isOpen }))}>
                  <ChevronDown size={15} aria-hidden="true" />{isOpen ? 'Hide Lots' : 'View Lots'}
                </button>
                {onRequest && stocks < lowStockLimit && <button type="button" className="grouped-inventory-button" onClick={() => onRequest(group.requestMedicine)}>
                  <Send size={14} aria-hidden="true" />Request
                </button>}
                {onDistribute && <button type="button" className="grouped-inventory-button" onClick={onDistribute}>
                  <Send size={14} aria-hidden="true" />Distribute
                </button>}
              </div>
            </div>
            {isOpen && <div className="grouped-inventory-expanded" role="row" id={lotsId}>
              <div role="cell" aria-colspan={5} className="grouped-inventory-lots">
                <div className="grouped-inventory-lot-heading" aria-hidden="true">
                  <span>Stock Record / Batch</span><span>Quantity</span><span>Issued</span><span>Expiry</span><span>Actions</span>
                </div>
                {lots.map((lot) => {
                  const condition = lotStockStatus(lot, today)
                  const status = condition === 'In Stock' && lot.stocks < lowStockLimit ? 'Low Stock' : condition
                  return <div key={lot.backendId} className="grouped-inventory-lot" data-highlighted={String(lot.backendId) === String(initialLotId)}>
                    <div><strong>{lot.id}</strong>{lot.batch && <small>{lot.batch}</small>}</div>
                    <div className="grouped-inventory-stock"><span>{lot.stocks.toLocaleString('en-PH')} units</span><StatusBadge status={status} /></div>
                    <div><small>Issued</small>{lot.issued || '—'}</div>
                    <div><small>Expiry</small>{lot.expiry ? <time dateTime={lot.expiry}>{lot.expiry}</time> : '—'}</div>
                    <div className="grouped-inventory-actions">
                      <button type="button" className="grouped-inventory-button" onClick={() => setCheckedLotId(lot.backendId)}>
                        <ClipboardCheck size={14} aria-hidden="true" />Review Lot
                      </button>
                      <button type="button" className="grouped-inventory-button" aria-label={`Edit ${lot.id}`} onClick={() => onEdit(lot)}>
                        <Edit size={14} aria-hidden="true" />Edit
                      </button>
                    </div>
                  </div>
                })}
              </div>
            </div>}
          </div>
        })}
      </div> : <p className="patient-alert" role="status">{loaded ? 'No medicines found.' : 'Loading medicine inventory…'}</p>}
      {checkedLot && <MedicineLotCheckDialog key={checkedLot.backendId} lot={checkedLot} onSaved={onLotSaved} onClose={() => setCheckedLotId(null)} />}
    </section>
  )
}
