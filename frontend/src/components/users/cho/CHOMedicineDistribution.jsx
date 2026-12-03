import catalog from '../../../../../backend/core/data/medicine_catalog.json'
import InventoryMedicineFields from '../shared/InventoryMedicineFields'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, Check, PackagePlus, X } from 'lucide-react'
import { compareMedicineInventory, fetchMedicineInventory, normalizeMedicineName, saveMedicineInventory } from '../../../services/medicines'
import { getApiErrorMessage } from '../../../services/apiErrors'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import { MedicineCardText } from '../shared/MedicineCardList'
import GroupedMedicineInventory from '../shared/GroupedMedicineInventory'
import { groupMedicineStockLots, inventoryToday } from '../../../services/medicineStockLots'
import MedicineTypeFilters from '../pharmacist/MedicineTypeFilters'
import '../pharmacist/PharmacistInventoryUI.css'

const emptyFilters = { search: '', category: '', issued: '', type: '', dosage: '' }
const catalogFormulations = new Map(catalog.map(({ name, reference_presentations }) => [
  normalizeMedicineName(name),
  [...new Set(reference_presentations.map(({ form, strength }) => (
    [form, strength].filter((value) => value && !/^to be verified$/i.test(value.trim())).join(' · ')
  )).filter(Boolean))],
]))

function InventoryFormulation({ medicine }) {
  const references = !medicine.hasRecordedFormulation && medicine.stocks === 0
    ? catalogFormulations.get(normalizeMedicineName(medicine.name)) : null
  if (!references?.length) return <MedicineCardText value={medicine.type} detail={medicine.dosage} />

  return (
    <div className="pharma-inventory-formulation-reference">
      {references.map((reference) => <span key={reference} data-preserve-case>{reference}</span>)}
      <small>Catalog reference</small>
    </div>
  )
}

function nextDate(value) {
  const date = new Date(`${value}T00:00:00Z`)
  if (Number.isNaN(date.valueOf())) return ''
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function CHOMedicineDistribution({ initialSearch = '', initialLotId, onInventorySaved, onDistribute }) {
  const [filters, setFilters] = useState(() => ({ ...emptyFilters, search: initialSearch }))
  const [medicines, setMedicines] = useState([])
  const [inventoryLoaded, setInventoryLoaded] = useState(false)
  const [showAddMedicine, setShowAddMedicine] = useState(false)
  const [medicineForEdit, setMedicineForEdit] = useState(null)
  const [errorMessage, setErrorMessage] = useState('')
  const [formError, setFormError] = useState('')
  const [issued, setIssued] = useState('')
  const [expiry, setExpiry] = useState('')
  const [isSaving, setIsSaving] = useState(false)
  const register = useRef(null)
  const scrollToStart = () => { if (register.current) register.current.scrollTop = 0 }
  const today = inventoryToday()
  const keepingHistoricalExpiry = expiry && expiry === medicineForEdit?.expiry && expiry > issued && expiry <= today
  const earliestExpiry = keepingHistoricalExpiry ? expiry : nextDate(issued > today ? issued : today)

  useEffect(() => {
    let isMounted = true

    const loadInventory = async () => {
      try {
        const backendMedicines = await fetchMedicineInventory()
        if (isMounted) {
          setMedicines(backendMedicines)
          setErrorMessage('')
        }
      } catch {
        if (isMounted) {
          setErrorMessage('Unable to load CHO medicine inventory from the backend.')
        }
      } finally {
        if (isMounted) setInventoryLoaded(true)
      }
    }

    loadInventory()

    return () => {
      isMounted = false
    }
  }, [])


  const categories = [...new Set([...catalog.map((item) => item.category), ...medicines.map((medicine) => medicine.category)])]

  const filteredGroups = useMemo(() => {
    const groups = groupMedicineStockLots([...medicines].sort(compareMedicineInventory), today)
    return groups.filter((group) => group.lots.some((medicine) => {
      const searchText = filters.search.toLowerCase()
      const matchesSearch =
        String(medicine.id || '').toLowerCase().includes(searchText) ||
        String(medicine.name || '').toLowerCase().includes(searchText) ||
        String(medicine.type || '').toLowerCase().includes(searchText) ||
        String(medicine.dosage || '').toLowerCase().includes(searchText) ||
        String(medicine.batch || '').toLowerCase().includes(searchText) ||
        String(medicine.category || '').toLowerCase().includes(searchText)

      return (
        matchesSearch &&
        (!filters.category || medicine.category === filters.category) &&
        (!filters.type || medicine.type === filters.type) &&
        (!filters.dosage || medicine.dosage === filters.dosage) &&
        (!filters.issued || medicine.issued === filters.issued)
      )
    }))
  }, [filters, medicines, today])

  const updateStockLot = (savedLot) => {
    setMedicines((items) => items.some((lot) => lot.backendId === savedLot.backendId)
      ? items.map((lot) => lot.backendId === savedLot.backendId ? savedLot : lot)
      : [savedLot, ...items])
    void onInventorySaved?.()
  }

  const updateFilter = (field, value) => {
    scrollToStart()
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  const handleSaveMedicine = async (event) => {
    event.preventDefault()
    if (isSaving) return

    const formData = new FormData(event.currentTarget)
    const read = (field) => String(formData.get(field) ?? '').trim()
    const savedMedicine = {
      backendId: medicineForEdit?.backendId,
      formulationVerified: read('formulation_verified') === 'on',
      category: read('category'),
      name: read('name'),
      type: read('type'),
      dosage: read('dosage'),
      batch: medicineForEdit?.batch || '',
      stocks: Number(read('stocks')),
      issued: read('issued'),
      expiry: read('expiry'),
    }
    if (!savedMedicine.name) {
      setFormError('Select a medicine from the predefined list.')
      return
    }
    if (!savedMedicine.category || !savedMedicine.type || !savedMedicine.dosage || !read('stocks') ||
        !savedMedicine.issued || !savedMedicine.expiry || !savedMedicine.formulationVerified) {
      setFormError('Complete all fields and confirm the formulation before saving.')
      return
    }
    if (!Number.isInteger(savedMedicine.stocks) || savedMedicine.stocks < 0) {
      setFormError('Enter a whole stock quantity of zero or more.')
      return
    }
    if (savedMedicine.expiry <= savedMedicine.issued) {
      setFormError('Expiry must be after the issue date.')
      return
    }
    if (savedMedicine.expiry !== medicineForEdit?.expiry && savedMedicine.expiry <= today) {
      setFormError('Choose a new expiry date after today.')
      return
    }

    try {
      setIsSaving(true)
      setFormError('')
      const backendMedicine = await saveMedicineInventory(savedMedicine)
      updateStockLot(backendMedicine)
      setShowAddMedicine(false)
      setMedicineForEdit(null)
      setErrorMessage('')
    } catch (error) {
      setFormError(getApiErrorMessage(error, 'Unable to save medicine inventory.'))
    } finally {
      setIsSaving(false)
    }
  }

  const openMedicineForm = (medicine = null) => {
    setMedicineForEdit(medicine)
    setIssued(medicine?.issued || today)
    setExpiry(medicine?.expiry || '')
    setFormError('')
    setShowAddMedicine(true)
  }

  const closeMedicineForm = () => {
    setShowAddMedicine(false)
    setMedicineForEdit(null)
  }

  return (
    <div className="pharma-inventory-ui pharmacist-medicine-list">
      <div className="cho-page-heading">
        <div>
          <span>Medicine</span>
          <h1>Medicine Inventory</h1>
          <p>List of available medicine for CHO distribution.</p>
        </div>
      </div>

      <BHCFilterToolbar
        placeholder="Search medicine..."
        value={filters.search}
        onSearch={(value) => updateFilter('search', value)}
        active={Boolean(filters.category || filters.issued || filters.type || filters.dosage)}
        actions={
          <button className="add-patient-button" type="button" onClick={() => openMedicineForm()}>
            <PackagePlus size={15} aria-hidden="true" />Add Medicine
          </button>
        }
      >
        <label>
          Category
          <select value={filters.category} onChange={(event) => updateFilter('category', event.target.value)}>
            <option value="">All Categories</option>
            {categories.map((category) => <option key={category}>{category}</option>)}
          </select>
        </label>
        <MedicineTypeFilters medicines={medicines} filters={filters} onChange={updateFilter} />
        <label>
          Date Issued
          <input type="date" value={filters.issued} onChange={(event) => updateFilter('issued', event.target.value)} />
        </label>
        <button type="button" onClick={() => { setFilters(emptyFilters); scrollToStart() }}>Reset Filters</button>
      </BHCFilterToolbar>

      {errorMessage && <p className="patient-alert" role="alert"><AlertTriangle size={16} />{errorMessage}</p>}
      <GroupedMedicineInventory groups={filteredGroups} stockLots={medicines} listRef={register} initialLotId={initialLotId} loaded={inventoryLoaded}
        lowStockLimit={11} onEdit={openMedicineForm} onLotSaved={updateStockLot} onDistribute={onDistribute}
        renderFormulation={(medicine) => <InventoryFormulation medicine={medicine} />} />

      {showAddMedicine && (
        <div className="patient-modal-backdrop" role="presentation">
          <section className="mc-modal patient-modal medicine-modal" role="dialog" aria-modal="true" aria-label="Medicine form">
            <header className="mc-modal-header">
              <h2>{medicineForEdit ? 'Edit Medicine' : 'Add Medicine'}</h2>
              <button className="mc-modal-close" type="button" aria-label="Close medicine form" onClick={closeMedicineForm} disabled={isSaving}>
                <X size={18} />
              </button>
            </header>

            <form className="mc-modal-form mc-modal-fields medicine-form" onSubmit={handleSaveMedicine}>
              <InventoryMedicineFields key={medicineForEdit?.id || 'new'} medicine={medicineForEdit}>
                <label>
                  <span>Quantity *</span>
                  <input name="stocks" type="number" min="0" step="1" defaultValue={medicineForEdit?.stocks ?? ''} placeholder="Enter quantity" aria-label="Quantity" required />
                </label>
                <label>
                  <span>Issued *</span>
                  <input name="issued" type="date" value={issued} onChange={(event) => setIssued(event.target.value)} required />
                </label>
                <label>
                  <span>Expiry *</span>
                  <input name="expiry" type="date" min={earliestExpiry} value={expiry} onChange={(event) => setExpiry(event.target.value)} aria-describedby="medicine-expiry-help" required />
                  <small id="medicine-expiry-help">{keepingHistoricalExpiry
                    ? 'You can keep the recorded expiry. Any new expiry must be after today and the issue date.'
                    : 'Expiry must be after today and the issue date.'}</small>
                </label>
              </InventoryMedicineFields>
              {formError && <p className="patient-alert" role="alert">{formError}</p>}
              <footer className="mc-modal-actions medicine-form-actions">
                <button className="mc-modal-button mc-modal-secondary" type="button" onClick={closeMedicineForm} disabled={isSaving}>
                  <ArrowLeft size={15} />
                  Cancel
                </button>
                <button className="mc-modal-button mc-modal-primary" type="submit" disabled={isSaving}>
                  <Check size={15} />
                  {isSaving ? 'Saving...' : 'Save Medicine'}
                </button>
              </footer>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

export default CHOMedicineDistribution
