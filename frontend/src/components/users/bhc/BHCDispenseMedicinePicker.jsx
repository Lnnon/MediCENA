import { useState } from 'react'
import { Plus } from 'lucide-react'
import medicineCatalog from '../../../../../backend/core/data/medicine_catalog.json'
import { normalizeMedicineName } from '../../../services/medicines'
import { compareStockLotExpiry } from '../../../services/medicineStockLots'
import SearchableReferralSelect from '../shared/SearchableReferralSelect'

const emptySelection = { name: '', type: '', dosage: '', lot: '' }
const typeKey = (item) => normalizeMedicineName(item.type) || 'unspecified'
const dosageKey = (item) => normalizeMedicineName(item.dosage).replace(/\s+/g, '') || 'unspecified'
const catalogNames = medicineCatalog.map((item) => ({
  value: normalizeMedicineName(item.name), label: item.name, description: item.category,
}))

function lotLabel(item) {
  return [
    item.batch && `Batch ${item.batch}`,
    item.expiry && `Expires ${item.expiry}`,
    item.stocks !== undefined && `${item.stocks} available`,
  ].filter(Boolean).join(' · ') || `Catalog entry #${item.medicineId}`
}

export default function BHCDispenseMedicinePicker({
  options, referring, loading, disabled, selectingStock, requestedName, onNameChange, onAdd,
}) {
  const [selection, setSelection] = useState(emptySelection)
  const requestedOption = { value: normalizeMedicineName(requestedName), label: requestedName }
  const referralNames = requestedName
    ? [catalogNames.find((item) => item.value === requestedOption.value) || requestedOption]
    : catalogNames
  const names = referring
    ? referralNames
    : Array.from(new Map(options.map((item) => [normalizeMedicineName(item.name), item.name])),
      ([value, label]) => ({ value, label }))
  const medicines = options.filter((item) => normalizeMedicineName(item.name) === selection.name)
  const types = new Map(medicines.map((item) => [typeKey(item), item.type || 'Unspecified type']))
  const typedMedicines = medicines.filter((item) => typeKey(item) === selection.type)
  const dosages = new Map(typedMedicines.map((item) => [dosageKey(item), item.dosage || 'Unspecified dosage']))
  const lots = typedMedicines.filter((item) => dosageKey(item) === selection.dosage)
  if (!referring) lots.sort(compareStockLotExpiry)
  const selectedLot = lots.find((item) => String(item.medicineId) === selection.lot)
  const lotSelectionRequired = lots.length > 1 || Boolean(lots.length && !referring && selection.lot && !selectedLot)
  const medicine = lotSelectionRequired ? selectedLot : lots[0]

  return (
    <div className="bhc-dispense-picker">
      <div className="bhc-dispense-picker-fields">
        <div className="bhc-dispense-picker-name">
          <span aria-hidden="true">{referring ? 'Medicine Catalog' : 'Available BHC medicine'}</span>
          <SearchableReferralSelect value={selection.name} label="Medicine name"
            placeholder={names.length ? 'Search medicines…' : 'No medicines to add'}
            items={names}
            disabled={disabled || !names.length}
            onValueChange={(name) => {
              setSelection({ ...emptySelection, name })
              onNameChange?.(names.find((item) => item.value === name)?.label || '')
            }} />
        </div>
        <label>Type
          <select value={selection.type} disabled={disabled || !types.size} onChange={(event) => {
            const type = event.target.value
            const strengths = new Set(medicines.filter((item) => typeKey(item) === type).map(dosageKey))
            const dosage = strengths.size === 1 ? [...strengths][0] : ''
            setSelection({ ...selection, type, dosage, lot: '' })
          }}>
            <option value="">Select type</option>
            {Array.from(types, ([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
        <label>Dosage
          <select value={selection.dosage} disabled={disabled || !dosages.size}
            onChange={(event) => setSelection({ ...selection, dosage: event.target.value, lot: '' })}>
            <option value="">Select dosage</option>
            {Array.from(dosages, ([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      </div>
      {referring && selection.name && !types.size && (
        <p className="bhc-patient-cart-hint" role="status">
          {loading ? 'Loading CHO Pharmacy forms and strengths…' : 'No additional CHO Pharmacy forms or strengths to select for this medicine.'}
          {!loading && requestedName && ' For manual review, mark the medicine as Not Available in the patient request.'}
        </p>
      )}
      <div className="bhc-dispense-picker-actions">
        {lotSelectionRequired && (
          <label>{referring ? 'Catalog entry' : 'Stock lot'}
            <select value={selectedLot ? selection.lot : ''} disabled={disabled}
              onChange={(event) => setSelection({ ...selection, lot: event.target.value })}>
              <option value="">{referring ? 'Select catalog entry' : 'Select stock lot'}</option>
              {lots.map((item) => <option key={item.medicineId} value={item.medicineId}>{lotLabel(item)}</option>)}
            </select>
          </label>
        )}
        {!lotSelectionRequired && medicine && !referring && <small>{lotLabel(medicine)}</small>}
        <button className="mc-modal-button mc-modal-primary" type="button" disabled={disabled || !medicine}
          onClick={() => {
            onAdd(medicine.medicineId)
            setSelection(emptySelection)
            onNameChange?.('')
          }}>
          <Plus size={15} aria-hidden="true" /> {selectingStock ? 'Select Stock' : 'Add to cart'}
        </button>
      </div>
    </div>
  )
}
