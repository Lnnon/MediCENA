export default function MedicineTypeFilters({ medicines, filters, onChange }) {
  return ['type', 'dosage'].map((field) => {
    const label = field === 'type' ? 'Type' : 'Dosage'
    const options = [...new Set(medicines.map((item) => item[field]).filter(Boolean))]
      .sort((first, second) => first.localeCompare(second, undefined, { numeric: true }))

    return (
      <label key={field}>
        {label}
        <select value={filters[field]} onChange={(event) => onChange(field, event.target.value)}>
          <option value="">All {label}s</option>
          {options.map((option) => <option key={option}>{option}</option>)}
        </select>
      </label>
    )
  })
}
