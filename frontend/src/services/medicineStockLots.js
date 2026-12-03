import { normalizeMedicineName } from './medicines'

const manilaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })
export const inventoryToday = () => manilaDate.format(new Date())

export function inventoryFormulationKey(item) {
  const name = normalizeMedicineName(item.name || item.medicineName)
  const form = normalizeMedicineName(item.type)
  const strength = normalizeMedicineName(item.dosage).replace(/\s+/g, '')
  return name && form && form !== 'medicine' && strength && strength !== 'notset'
    ? JSON.stringify([name, form, strength])
    : JSON.stringify(['lot', item.medicineId])
}

export function daysUntilExpiry(date, today = inventoryToday()) {
  return date ? Math.round((Date.parse(date) - Date.parse(today)) / 86400000) : null
}

export function compareStockLotExpiry(left, right) {
  return (left.expiry || '9999').localeCompare(right.expiry || '9999') || left.medicineId - right.medicineId
}

export function lotStockStatus(lot, today) {
  const days = daysUntilExpiry(lot.expiry, today)
  if (days !== null && days < 0) return 'Expired'
  if (!lot.stocks) return 'Out of Stock'
  if (days !== null && days <= 30) return 'Expiring Soon'
  return lot.expiry ? 'In Stock' : 'Check expiry'
}

export function groupMedicineStockLots(medicines, today = inventoryToday()) {
  const groups = new Map()
  for (const lot of medicines) {
    const key = inventoryFormulationKey(lot)
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push(lot)
  }

  return [...groups].map(([key, lots]) => {
    lots.sort(compareStockLotExpiry)
    const usable = lots.filter((lot) => lot.stocks > 0 && (!lot.expiry || lot.expiry >= today))
    return {
      key,
      lots,
      medicine: usable[0] || lots[0],
      requestMedicine: lots.reduce((oldest, lot) => oldest.medicineId < lot.medicineId ? oldest : lot),
      stocks: usable.reduce((total, lot) => total + lot.stocks, 0),
      expiry: usable.find((lot) => lot.expiry)?.expiry || '',
    }
  })
}
