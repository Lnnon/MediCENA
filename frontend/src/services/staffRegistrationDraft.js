export const STAFF_REGISTRATION_HASH = '#register'
const draftKey = 'medicena-staff-registration-draft'
const photoDatabase = 'medicena-registration-drafts'
const photoStore = 'photos'
const lifetime = 24 * 60 * 60 * 1000
const roles = new Set(['pharmacist', 'opd', 'bhc', 'doctor'])
const detailNames = [
  'first_name', 'middle_initial', 'last_name', 'staff_id_number', 'office',
  'barangay_designation', 'specialty', 'other_specialty', 'contact_number', 'email', 'username',
]

function draftDetails(details = {}, legacy = false) {
  return Object.fromEntries([...detailNames, ...(legacy ? ['full_name'] : [])]
    .filter((name) => typeof details?.[name] === 'string')
    .map((name) => [name, details[name]]))
}

export function createStaffDraftId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

export function readStaffRegistrationDraft(storage) {
  try {
    const target = storage || globalThis.sessionStorage
    const draft = JSON.parse(target.getItem(draftKey))
    if (!draft || !roles.has(draft.role)) return {}
    if (draft.updatedAt && Date.now() - draft.updatedAt > lifetime) {
      target.removeItem(draftKey)
      return {}
    }
    return {
      id: typeof draft.id === 'string' ? draft.id : '',
      role: draft.role,
      step: Number.isInteger(draft.step) ? Math.max(0, Math.min(3, draft.step)) : 0,
      details: draftDetails(draft.details, true),
      detectedPosition: typeof draft.detectedPosition === 'string' ? draft.detectedPosition : '',
    }
  } catch {
    return {}
  }
}

export function saveStaffRegistrationDraft(draft, storage) {
  try {
    const target = storage || globalThis.sessionStorage
    target.setItem(draftKey, JSON.stringify({
      id: draft.id, role: draft.role, step: draft.step,
      details: draftDetails(draft.details), detectedPosition: draft.detectedPosition || '', updatedAt: Date.now(),
    }))
    return true
  } catch {
    return false
  }
}

// Never restore a step that would skip a required photo after storage is lost.
export function resumeStaffRegistrationStep(draft, { facePhoto, photo } = {}) {
  if (!roles.has(draft.role)) return 0
  const requested = Math.max(0, Math.min(3, draft.step || 0))
  if (requested > 1 && !facePhoto) return 1
  if (requested > 2 && !photo) return 2
  return requested
}

function photoTransaction(mode, operation) {
  return new Promise((resolve, reject) => {
    if (!globalThis.indexedDB) {
      reject(new Error('This browser cannot save photos between page reloads.'))
      return
    }
    const request = globalThis.indexedDB.open(photoDatabase, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(photoStore)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const database = request.result
      let result
      try {
        const transaction = database.transaction(photoStore, mode)
        const reading = operation(transaction.objectStore(photoStore))
        if (reading) reading.onsuccess = () => { result = reading.result }
        transaction.oncomplete = () => { database.close(); resolve(result) }
        transaction.onabort = () => { database.close(); reject(transaction.error || new Error('Unable to save the registration photos.')) }
      } catch (error) {
        database.close()
        reject(error)
      }
    }
  })
}

// Serialize photo writes and deletion so an older save cannot recreate a submitted draft.
let photoWrites = Promise.resolve()
function writePhotos(operation) {
  const writing = photoWrites.catch(() => {}).then(() => photoTransaction('readwrite', operation))
  photoWrites = writing
  return writing
}

export async function loadStaffRegistrationPhotos(id) {
  const saved = await photoTransaction('readonly', (store) => store.get(id))
  if (!saved || saved.expiresAt < Date.now()) return {}
  return { facePhoto: saved.facePhoto || null, photo: saved.photo || null }
}

export function saveStaffRegistrationPhotos(id, { facePhoto, photo }) {
  return writePhotos((store) => {
    const expired = store.openCursor()
    expired.onsuccess = () => {
      const cursor = expired.result
      if (!cursor) return
      if (cursor.value.expiresAt < Date.now()) cursor.delete()
      cursor.continue()
    }
    store.put({ facePhoto, photo, expiresAt: Date.now() + lifetime }, id)
  })
}

export function clearStaffRegistrationDraft(id, storage) {
  try { (storage || globalThis.sessionStorage).removeItem(draftKey) } catch { /* Storage may be disabled. */ }
  return writePhotos((store) => { store.delete(id) })
}
