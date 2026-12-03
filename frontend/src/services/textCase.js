// Only free-text record fields are changed in requests. Choice values, credentials,
// identifiers and medicine catalogue values must keep their original spelling.
const recordTextKeys = new Set([
  'firstname', 'middlename', 'middleinitial', 'lastname', 'fullname', 'suffix',
  'address', 'office', 'otherspecialty', 'notes', 'remarks', 'declinenotes',
  'chiefcomplaint', 'reasonforreferral', 'otherdiagnosis', 'diagnosis',
  'subjective', 'objective', 'assessment', 'treatmentplan', 'instructions',
  'certificatepurpose', 'certificaterecommendations', 'dose', 'dosage', 'frequency', 'duration',
])

export function normalizeTextPayload(value, key = '', parentKey = '') {
  const normalizedKey = key.replaceAll('_', '').toLowerCase()
  const normalizedParentKey = parentKey.replaceAll('_', '').toLowerCase()
  if (typeof value === 'string') {
    const isPrescriptionDosage = ['prescriptions', 'revieweditems'].includes(normalizedParentKey) && normalizedKey === 'dosage'
    return recordTextKeys.has(normalizedKey) && !isPrescriptionDosage ? value.toUpperCase() : value
  }
  if (typeof FormData !== 'undefined' && value instanceof FormData) {
    const result = new FormData()
    for (const [name, entry] of value) result.append(name, normalizeTextPayload(entry, name, parentKey))
    return result
  }
  if (Array.isArray(value)) return value.map((entry) => normalizeTextPayload(entry, key, parentKey))
  if (value && (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null)) {
    return Object.fromEntries(Object.entries(value).map(([name, entry]) => [name, normalizeTextPayload(entry, name, key)]))
  }
  return value
}

export function shouldUppercaseField(field) {
  if (!field || field.disabled || field.readOnly) return false
  if (field.tagName !== 'TEXTAREA' && (field.tagName !== 'INPUT' || !['text', 'search'].includes(field.type))) return false
  if (field.closest('[data-preserve-case]')) return false
  if (field.getAttribute('role') === 'combobox') return false
  const identity = `${field.name} ${field.id}`
  const autocomplete = field.autocomplete || ''
  return !/username|user[-_]?id|password|token|secret|credential|(?:^|[\s_-])code(?:$|[\s_-])/i.test(identity)
    && !/(?:username|password|email|url|one-time-code)/i.test(autocomplete)
}

export function installUppercaseFields(target = document) {
  const normalize = (event) => {
    const field = event.target
    if (event.isComposing || !shouldUppercaseField(field)) return
    const original = field.value
    const uppercase = original.toUpperCase()
    if (original === uppercase) return
    const { selectionStart, selectionEnd, selectionDirection } = field
    const view = field.ownerDocument.defaultView
    const prototype = field.tagName === 'TEXTAREA' ? view.HTMLTextAreaElement.prototype : view.HTMLInputElement.prototype
    // Bypass React's value tracker so its onChange receives the normalized value.
    Object.getOwnPropertyDescriptor(prototype, 'value').set.call(field, uppercase)
    if (selectionStart !== null) field.setSelectionRange(original.slice(0, selectionStart).toUpperCase().length,
      original.slice(0, selectionEnd).toUpperCase().length, selectionDirection)
    if (event.type === 'compositionend') field.dispatchEvent(new view.Event('input', { bubbles: true }))
  }
  target.addEventListener('input', normalize, true)
  target.addEventListener('compositionend', normalize, true)
  return () => {
    target.removeEventListener('input', normalize, true)
    target.removeEventListener('compositionend', normalize, true)
  }
}
