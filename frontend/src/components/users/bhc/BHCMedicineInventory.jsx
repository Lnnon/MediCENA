import { getApiErrorMessage } from '../../../services/apiErrors'
import { compareMedicineInventory } from '../../../services/medicines'
import catalog from '../../../../../backend/core/data/medicine_catalog.json'
import BHCFilterToolbar from './BHCFilterToolbar'
import GroupedMedicineInventory from '../shared/GroupedMedicineInventory'
import InventoryMedicineFields from '../shared/InventoryMedicineFields'
import MedicineRequestCart from './MedicineRequestCart'
import { useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, ArrowLeft, CalendarDays, Check, Filter, Link, PackagePlus, X } from 'lucide-react'
import { createMedicineRequest, fetchMedicineInventory, fetchMedicineRequestsForBhc, saveMedicineInventory } from '../../../services/medicines'
import { groupMedicineStockLots, inventoryFormulationKey, inventoryToday } from '../../../services/medicineStockLots'
import './BHCInventoryMatch.css'



const LOW_STOCK_THRESHOLD = 20
const MAX_INVENTORY_QUANTITY = 1000
const MAX_REQUEST_QUANTITY = 1000
const emptyFilters = { search: '', category: '', issued: '' }
const isLowStock = (medicine) => medicine.stocks < LOW_STOCK_THRESHOLD
const getTodayDate = inventoryToday
const cartItem = (group) => ({ ...group.requestMedicine, stocks: group.stocks, quantity: MAX_REQUEST_QUANTITY })
const nextDate = (value) => {
  const date = new Date(`${value}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

function MedicineStockFields({ medicine }) {
  const [issued, setIssued] = useState(medicine?.issued || getTodayDate())
  const minimumQuantity = medicine ? 0 : 1
  const minimumExpiry = nextDate(issued > getTodayDate() ? issued : getTodayDate())
  const historicalExpiry = medicine?.expiry && medicine.expiry <= getTodayDate()
  return <>
    <label>
      <span>Quantity *</span>
      <input name="stocks" type="number" min={minimumQuantity} max={MAX_INVENTORY_QUANTITY} step="1"
        defaultValue={medicine?.stocks ?? ''} placeholder="Enter quantity" aria-label="Quantity" aria-describedby="bhc-stock-quantity-help" required />
      <small id="bhc-stock-quantity-help">{minimumQuantity} to 1,000 units</small>
    </label>
    <label>
      <span>Issued *</span>
      <input name="issued" type="date" value={issued} onChange={(event) => setIssued(event.target.value)} required />
    </label>
    <label>
      <span>Expiry *</span>
      <input name="expiry" type="date" min={historicalExpiry ? undefined : minimumExpiry}
        readOnly={Boolean(historicalExpiry)} defaultValue={medicine?.expiry || ''} required />
    </label>
  </>
}

const getRequestErrorMessage = (error) => getApiErrorMessage(error, 'Unable to submit medicine request.')

function BHCMedicineInventory({ onRequestSubmit, currentUserName = 'BHC Staff', initialLotId }) {
  const [showAddMedicine, setShowAddMedicine] = useState(false)
  const [medicineForRequest, setMedicineForRequest] = useState(null)
  const [medicineForEdit, setMedicineForEdit] = useState(null)
  const [medicines, setMedicines] = useState([])
  const [inventoryLoaded, setInventoryLoaded] = useState(false)
  const [filters, setFilters] = useState(emptyFilters)
  const [isSaving, setIsSaving] = useState(false)
  const [errorMessage, setErrorMessage] = useState('')
  const [requestCart, setRequestCart] = useState([])
  const [checkedFormulations, setCheckedFormulations] = useState([])
  const [showRequestCart, setShowRequestCart] = useState(false)
  const [stockFilter, setStockFilter] = useState('all')
  const [pendingFormulations, setPendingFormulations] = useState(null)
  const inventoryCards = useRef(null)

  useEffect(() => {
    if (inventoryCards.current) inventoryCards.current.scrollTop = 0
  }, [filters, stockFilter])

  useEffect(() => {
    let isMounted = true

    const loadInventory = async () => {
      try {
        const backendMedicines = await fetchMedicineInventory()
        if (isMounted) {
          setMedicines(backendMedicines)
          setInventoryLoaded(true)
          setErrorMessage('')
        }
        try {
          const requests = await fetchMedicineRequestsForBhc()
          if (!isMounted) return
          const pending = new Set(requests.filter((request) => !request.patientRequestId && ['requested', 'approved', 'dispatched'].includes(request.rawStatus)).map(inventoryFormulationKey))
          setPendingFormulations(pending)
          const suggested = groupMedicineStockLots(backendMedicines).filter((group) => isLowStock(group) && !pending.has(group.key))
          setRequestCart((current) => [...new Map([
            ...suggested.map((group) => [group.key, { ...cartItem(group), automatic: true }]),
            ...current.map((item) => [inventoryFormulationKey(item), item]),
          ]).values()])
        } catch {
          if (isMounted) setErrorMessage('Inventory loaded, but existing requests could not be checked. Automatic cart selection is paused; you can still select medicines manually.')
        }
      } catch {
        if (isMounted) {
          setInventoryLoaded(true)
          setErrorMessage('Unable to load medicine inventory from the backend.')
        }
      }
    }

    loadInventory()

    return () => {
      isMounted = false
    }
  }, [])


  const today = getTodayDate()
  const groups = useMemo(() => groupMedicineStockLots([...medicines].sort(compareMedicineInventory), today), [medicines, today])
  const matchingGroups = useMemo(() => {
    const searchText = filters.search.trim().toLowerCase()
    return groups.filter((group) => group.lots.some((medicine) => {
      const matchesSearch = [medicine.name, medicine.type, medicine.dosage, medicine.category, medicine.id, medicine.batch]
        .some((value) => value.toLowerCase().includes(searchText))
      const matchesCategory = !filters.category || medicine.category === filters.category
      const matchesIssued = !filters.issued || medicine.issued === filters.issued
      return matchesSearch && matchesCategory && matchesIssued
    }))
  }, [filters, groups])
  const stockTabs = [
    { value: 'all', label: 'All Medicines', items: matchingGroups },
    { value: 'low', label: 'Low Stock', items: matchingGroups.filter(isLowStock) },
    { value: 'stocked', label: 'In Stock', items: matchingGroups.filter((group) => !isLowStock(group)) },
  ]
  const filteredGroups = stockTabs.find(({ value }) => value === stockFilter).items

  const categories = [...new Set([...catalog.map((item) => item.category), ...medicines.map((medicine) => medicine.category)])]
  const isSelected = (group) => checkedFormulations.includes(group.key)
  const allVisibleSelected = filteredGroups.length > 0 && filteredGroups.every(isSelected)
  const toggleMedicine = (group) => {
    const wasChecked = isSelected(group)
    setCheckedFormulations((keys) => wasChecked ? keys.filter((key) => key !== group.key) : [...keys, group.key])
    setRequestCart((items) => wasChecked
      ? items.filter((item) => inventoryFormulationKey(item) !== group.key)
      : items.some((item) => inventoryFormulationKey(item) === group.key)
        ? items.map((item) => inventoryFormulationKey(item) === group.key ? { ...item, automatic: false } : item)
        : [...items, cartItem(group)])
  }
  const toggleVisible = () => {
    const visibleKeys = new Set(filteredGroups.map((group) => group.key))
    setCheckedFormulations((keys) => allVisibleSelected
      ? keys.filter((key) => !visibleKeys.has(key)) : [...new Set([...keys, ...visibleKeys])])
    setRequestCart((items) => {
      if (allVisibleSelected) return items.filter((item) => !visibleKeys.has(inventoryFormulationKey(item)))
      const selected = new Map(items.map((item) => [inventoryFormulationKey(item), item]))
      filteredGroups.forEach((group) => {
        const item = selected.get(group.key)
        selected.set(group.key, item ? { ...item, automatic: false } : cartItem(group))
      })
      return [...selected.values()]
    })
  }

  const updateStockLot = (savedLot) => {
    const next = medicines.some((item) => item.backendId === savedLot.backendId)
      ? medicines.map((item) => item.backendId === savedLot.backendId ? savedLot : item)
      : [savedLot, ...medicines]
    const byKey = new Map(groupMedicineStockLots(next, today).map((group) => [group.key, group]))
    setMedicines(next)
    setCheckedFormulations((keys) => keys.filter((key) => byKey.has(key)))
    setRequestCart((items) => {
      const adjusted = items.flatMap((item) => {
        const group = byKey.get(inventoryFormulationKey(item))
        return group && (!item.automatic || isLowStock(group)) ? [{ ...cartItem(group), quantity: item.quantity, automatic: item.automatic }] : []
      })
      for (const group of byKey.values()) {
        const previous = groups.find((item) => item.key === group.key)
        if ((!previous || !isLowStock(previous)) && isLowStock(group) && pendingFormulations && !pendingFormulations.has(group.key)
          && !adjusted.some((item) => inventoryFormulationKey(item) === group.key)) {
          adjusted.push({ ...cartItem(group), automatic: true })
        }
      }
      return adjusted
    })
  }

  const handleFilterChange = (field, value) => {
    setFilters((currentFilters) => ({ ...currentFilters, [field]: value }))
  }

  const closeMedicineForm = () => {
    setShowAddMedicine(false)
    setMedicineForEdit(null)
  }

  const handleAddMedicine = async (event) => {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)
    if (!formData.get('name')) { setErrorMessage('Select a medicine from the predefined list.'); return }
    const stockValue = String(formData.get('stocks') ?? '').trim()
    const quantity = Number(stockValue)
    const minimumQuantity = medicineForEdit ? 0 : 1
    if (!stockValue || !Number.isInteger(quantity) || quantity < minimumQuantity || quantity > MAX_INVENTORY_QUANTITY) {
      setErrorMessage(`Quantity must be a whole number from ${minimumQuantity} to ${MAX_INVENTORY_QUANTITY}.`)
      return
    }
    const expiry = formData.get('expiry')
    const unchangedExpiry = medicineForEdit?.expiry === expiry
    if (!expiry || (!unchangedExpiry && expiry <= getTodayDate()) || expiry <= formData.get('issued')) {
      setErrorMessage('Choose an expiry date after today and after the issue date.')
      return
    }
    const medicinePayload = {
      backendId: medicineForEdit?.backendId,
      formulationVerified: formData.get('formulation_verified') === 'on',
      category: formData.get('category'),
      name: formData.get('name'),
      type: formData.get('type'),
      dosage: formData.get('dosage'),
      batch: medicineForEdit?.batch || '',
      stocks: quantity,
      issued: formData.get('issued'),
      expiry,
    }

    try {
      setIsSaving(true)
      const savedMedicine = await saveMedicineInventory(medicinePayload)
      updateStockLot(savedMedicine)
      closeMedicineForm()
      setErrorMessage('')
    } catch (error) {
      setErrorMessage(getApiErrorMessage(error, 'Unable to save medicine inventory.'))
    } finally {
      setIsSaving(false)
    }
  }

  const handleSubmitRequest = async (event) => {
    event.preventDefault()

    const formData = new FormData(event.currentTarget)
    const quantity = Number(formData.get('quantity') || 0)

    if (quantity > MAX_REQUEST_QUANTITY) {
      setErrorMessage(`Medicine request quantity cannot exceed ${MAX_REQUEST_QUANTITY}.`)
      return
    }

    let createdRequest

    try {
      setIsSaving(true)
      createdRequest = await createMedicineRequest({
        medicineId: medicineForRequest.medicineId,
        medicineName: formData.get('medicineName'),
        quantity,
      })
      setErrorMessage('')
    } catch (requestError) {
      setErrorMessage(getRequestErrorMessage(requestError))
      return
    } finally {
      setIsSaving(false)
    }

    onRequestSubmit?.(createdRequest)
    const key = inventoryFormulationKey(medicineForRequest)
    setPendingFormulations((pending) => new Set([...(pending || []), key]))
    setRequestCart((items) => items.filter((item) => inventoryFormulationKey(item) !== key))
    setCheckedFormulations((keys) => keys.filter((item) => item !== key))
    setMedicineForRequest(null)
  }

  return (
    <div className="bhc-inventory-ui">
      <div className="bhc-page-heading">
        <div>
          <span>Medicine</span>
          <h1>Medicine Inventory</h1>
          <p>Pharmaceutical stock management.</p>
        </div>
      </div>

      {errorMessage && (
        <div className="patient-alert">
          <AlertTriangle size={16} />
          {errorMessage}
        </div>
      )}

      <div className="bhc-list-tabs" role="group" aria-label="Filter by stock level">
        {stockTabs.map(({ value, label, items }) => (
          <button key={value} type="button" aria-pressed={stockFilter === value} onClick={() => setStockFilter(value)}>
            {label}<span>{items.length}</span>
          </button>
        ))}
      </div>

      <section className="bhc-inventory-list">
        <BHCFilterToolbar placeholder="Search medicine..." value={filters.search} onSearch={(value) => handleFilterChange('search', value)}
          active={filters.category || filters.issued || stockFilter !== 'all'} actions={<button
            className="add-patient-button"
            type="button"
            onClick={() => {
              setErrorMessage('')
              setMedicineForEdit(null)
              setShowAddMedicine(true)
            }}
          >
            <PackagePlus size={15} />
            Add Medicine
          </button>}>
          <label>
            <span>Category</span>
            <select value={filters.category} onChange={(event) => handleFilterChange('category', event.target.value)}>
              <option value="">All Categories</option>
              {categories.map((category) => (
                <option key={category}>{category}</option>
              ))}
            </select>
          </label>
          <label>
            <span>Date Issued</span>
            <div>
              <CalendarDays size={15} />
              <input
                type="date"
                value={filters.issued}
                onChange={(event) => handleFilterChange('issued', event.target.value)}
              />
            </div>
          </label>
          <button className="filter-button" type="button" onClick={() => { setFilters(emptyFilters); setStockFilter('all') }}>
            <Filter size={15} />
            Reset Filters
          </button>
        </BHCFilterToolbar>

        <div className="medicine-cart-toolbar">
          <label className="medicine-selection-control">
            <input
              type="checkbox"
              aria-label="Select all filtered medicines"
              checked={allVisibleSelected}
              disabled={!filteredGroups.length}
              ref={(node) => { if (node) node.indeterminate = !allVisibleSelected && filteredGroups.some(isSelected) }}
              onChange={toggleVisible}
            />
            Select all results
          </label>
          <small className="medicine-cart-note">Low-stock medicines without a pending request can be added automatically.</small>
          <div>
            {requestCart.length > 0 && <button type="button" onClick={() => { setRequestCart([]); setCheckedFormulations([]) }}>Clear cart</button>}
            <button type="button" className="medicine-cart-review" disabled={!requestCart.length} onClick={() => setShowRequestCart(true)}>
              Review Request Cart ({requestCart.length})
            </button>
          </div>
        </div>

        <GroupedMedicineInventory groups={filteredGroups} stockLots={medicines} listRef={inventoryCards} initialLotId={initialLotId}
          loaded={inventoryLoaded} lowStockLimit={LOW_STOCK_THRESHOLD}
          isSelected={isSelected} onSelect={toggleMedicine} onRequest={setMedicineForRequest} onLotSaved={updateStockLot}
          onEdit={(medicine) => {
            setErrorMessage('')
            setMedicineForEdit(medicine)
            setShowAddMedicine(true)
          }} />
      </section>

      {showAddMedicine && (
        <div className="patient-modal-backdrop" role="presentation">
          <section aria-modal="true" role="dialog" className="mc-modal patient-modal medicine-modal" aria-label="Add new medicine form">
            <header className="mc-modal-header">
              <h2>{medicineForEdit ? 'Edit Medicine' : 'Add New Medicine'}</h2>
              <button className="mc-modal-close" type="button" aria-label="Close add medicine form" onClick={closeMedicineForm}>
                <X size={18} />
              </button>
            </header>

            <form className="mc-modal-form mc-modal-fields medicine-form" onSubmit={handleAddMedicine}>
              <InventoryMedicineFields key={medicineForEdit?.id || 'new'} medicine={medicineForEdit}>
                <MedicineStockFields medicine={medicineForEdit} />
              </InventoryMedicineFields>
              {errorMessage && <p className="patient-alert" style={{ gridColumn: '1 / -1' }} role="alert">{errorMessage}</p>}

              <div className="mc-modal-actions medicine-form-actions">
                <button className="mc-modal-button mc-modal-secondary" type="button" onClick={closeMedicineForm}>
                  <ArrowLeft size={15} />
                  Cancel
                </button>
                <button className="mc-modal-button mc-modal-primary" type="submit" disabled={isSaving}>
                  <Check size={15} />
                  {isSaving ? 'Saving...' : 'Save Medicine'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {showRequestCart && <MedicineRequestCart items={requestCart} onChange={(items) => {
        setRequestCart(items)
        setCheckedFormulations((keys) => keys.filter((key) => items.some((item) => inventoryFormulationKey(item) === key)))
      }} onClose={() => setShowRequestCart(false)} onSubmitted={(requests) => {
        setRequestCart([])
        setCheckedFormulations([])
        setShowRequestCart(false)
        setPendingFormulations((pending) => new Set([...(pending || []), ...requests.map(inventoryFormulationKey)]))
        requests.forEach((request) => onRequestSubmit?.(request))
      }} />}

      {medicineForRequest && (
        <div className="patient-modal-backdrop" role="presentation">
          <section aria-modal="true" role="dialog" className="mc-modal patient-modal medicine-request-modal" aria-label="Medicine request form">
            <header className="mc-modal-header">
              <div>
                <h2>Medicine Request Form</h2>
                <p>Fill out the information to create a new request.</p>
              </div>
              <button className="mc-modal-close" type="button" aria-label="Close medicine request form" onClick={() => setMedicineForRequest(null)}>
                <X size={18} />
              </button>
            </header>

            <form className="mc-modal-form medicine-request-form" onSubmit={handleSubmitRequest}>
              <label className="full">
                <span>Medicine Name *</span>
                <input name="medicineName" type="text" defaultValue={medicineForRequest.name} placeholder="e.g., Paracetamol" required />
              </label>
              <label>
                <span>Requested From *</span>
                <select name="requestedFrom" defaultValue="City Health Office" required>
                  <option>City Health Office of Lucena</option>
                </select>
              </label>
              <label>
                <span>Date Requested *</span>
                <input name="dateRequested" type="date" defaultValue={getTodayDate()} required />
              </label>
              <label>
                <span>Quantity Required *</span>
                <input name="quantity" type="number" min="1" max={MAX_REQUEST_QUANTITY} defaultValue={MAX_REQUEST_QUANTITY} placeholder="Enter quantity" required />
              </label>
              <label className="full">
                <span>Requested by Address *</span>
                <input name="address" type="text" defaultValue={medicineForRequest.facility || 'Assigned barangay'} required />
                <small>Medicine requests are filed under the barangay assigned to your logged-in account.</small>
              </label>
              <label className="full">
                <span>Pick Up By *</span>
                <input name="pickUpBy" type="text" defaultValue={currentUserName} required />
              </label>

              <div className="mc-modal-actions medicine-form-actions">
                <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => setMedicineForRequest(null)}>
                  <ArrowLeft size={15} />
                  Cancel
                </button>
                <button className="mc-modal-button mc-modal-primary" type="submit" disabled={isSaving}>
                  <Link size={15} />
                  {isSaving ? 'Submitting...' : 'Submit Request'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}

export default BHCMedicineInventory


