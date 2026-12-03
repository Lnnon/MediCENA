import { useState } from 'react'
import MedicineCombobox from './MedicineCombobox'
import DosageCombobox from './DosageCombobox'
import { normalizeMedicineName } from '../../../services/medicines'
import medicines from '../../../../../backend/core/data/medicine_catalog.json'
import './InventoryMedicineFields.css'

const categories = [...new Set(medicines.map((item) => item.category))]
const medicineForms = ['Capsule', 'Tablet', 'Syrup']
const dosageKey = (value) => value.replace(/\s+/g, '').toLowerCase()

export default function InventoryMedicineFields({ medicine, children }) {
  const existing = medicines.find((item) => normalizeMedicineName(item.name) === normalizeMedicineName(medicine?.name))
  const [category, setCategory] = useState(existing?.category || medicine?.category || '')
  const [name, setName] = useState(existing?.name || medicine?.name || '')
  const [form, setForm] = useState(medicine?.type || '')
  const [strength, setStrength] = useState(medicine?.dosage || '')
  const entry = medicines.find((item) => item.name === name)
  const examples = entry?.reference_presentations || []
  const forms = [...new Map([...medicineForms, ...(medicine?.type ? [medicine.type] : [])]
    .map((item) => [normalizeMedicineName(item), item])).values()]
  const dosageOptions = [...new Map([
    ...examples,
    ...medicines.flatMap((item) => item.reference_presentations),
    ...(medicine && normalizeMedicineName(medicine.name) === normalizeMedicineName(name)
      && normalizeMedicineName(medicine?.type) === normalizeMedicineName(form) ? [{ form, strength: medicine.dosage }] : []),
  ].filter((item) => normalizeMedicineName(item.form) === normalizeMedicineName(form) && item.strength && !/^to be verified$/i.test(item.strength))
    .map((item) => [dosageKey(item.strength), item.strength])).values()]
    .sort((first, second) => first.localeCompare(second, undefined, { numeric: true }))
  return <>
    <label><span>Category *</span><select name="category" required value={category} onChange={(event) => {
      setCategory(event.target.value)
      if (entry?.category !== event.target.value) { setName(''); setForm(''); setStrength('') }
    }}><option value="">Select Category</option>{category && !categories.includes(category) && <option>{category}</option>}{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
    <label><span>Medicine Name *</span><MedicineCombobox value={name} onChange={(value) => {
      setName(value)
      const selected = medicines.find((item) => item.name === value)
      if (selected) setCategory(selected.category)
      setForm(''); setStrength('')
    }} /><input type="hidden" name="name" value={name} /></label>
    <label><span>Type *</span><select name="type" required value={form} onChange={(event) => { setForm(event.target.value); setStrength('') }}>
      <option value="">Select type</option>{forms.map((item) => <option key={item}>{item}</option>)}
    </select></label>
    <label><span>Dosage *</span><DosageCombobox value={strength} onChange={setStrength}
      options={dosageOptions} disabled={!form} />
    </label>
    {children}
    <label className="inventory-formulation-verification">
      <input type="checkbox" name="formulation_verified" required />
      <span>I verified the actual dosage form and strength against the product label and an authorized reference.</span>
    </label>
  </>
}
