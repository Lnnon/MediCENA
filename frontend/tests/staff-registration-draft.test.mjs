import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearStaffRegistrationDraft, readStaffRegistrationDraft, resumeStaffRegistrationStep, saveStaffRegistrationDraft,
} from '../src/services/staffRegistrationDraft.js'

function tabStorage() {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) || null,
    setItem: (key, value) => values.set(key, value),
    removeItem: (key) => values.delete(key),
  }
}

test('a camera-return reload restores the role, step, ID details and entered fields', () => {
  const tab = tabStorage()
  saveStaffRegistrationDraft({ id: 'camera-test', role: 'opd', step: 2, detectedPosition: 'Administrative Officer IV',
    details: { first_name: 'MARIA', staff_id_number: 'LC20260000123456', contact_number: '09123456789', email: 'sample@example.test' } }, tab)
  const restored = readStaffRegistrationDraft(tab)
  assert.equal(restored.id, 'camera-test')
  assert.equal(restored.role, 'opd')
  assert.equal(restored.detectedPosition, 'Administrative Officer IV')
  assert.equal(restored.details.staff_id_number, 'LC20260000123456')
  assert.equal(restored.details.email, 'sample@example.test')
  assert.equal(resumeStaffRegistrationStep(restored, { facePhoto: new Blob(['saved face']) }), 2)
})

test('a refresh can resume personal information only when both required photos were recovered', () => {
  const draft = { role: 'doctor', step: 3 }
  const facePhoto = new Blob(['face'])
  const photo = new Blob(['ID'])
  assert.equal(resumeStaffRegistrationStep(draft, { facePhoto, photo }), 3)
  assert.equal(resumeStaffRegistrationStep(draft, { facePhoto }), 2)
  assert.equal(resumeStaffRegistrationStep(draft, { photo }), 1)
  assert.equal(resumeStaffRegistrationStep(draft), 1)
  assert.equal(resumeStaffRegistrationStep({ role: 'unknown', step: 3 }, { facePhoto, photo }), 0)
})

test('passwords, tokens, photo contents and unexpected fields never enter the text draft', () => {
  const tab = tabStorage()
  saveStaffRegistrationDraft({ id: 'private-test', role: 'bhc', step: 3, password: 'DoNotSaveMe',
    confirm_password: 'DoNotSaveMe', facePhoto: 'photo contents', token: 'private token',
    details: { first_name: 'TEST', username: 'test-user', password: 'DoNotSaveMe', confirm_password: 'DoNotSaveMe', access: 'private token' } }, tab)
  const serialized = tab.getItem('medicena-staff-registration-draft')
  assert.doesNotMatch(serialized, /DoNotSaveMe|photo contents|private token|password|access/)
  assert.deepEqual(readStaffRegistrationDraft(tab).details, { first_name: 'TEST', username: 'test-user' })
})

test('old manually saved drafts still load and malformed or expired drafts recover safely', () => {
  const tab = tabStorage()
  const key = 'medicena-staff-registration-draft'
  tab.setItem(key, JSON.stringify({ role: 'pharmacist', details: { full_name: 'MARIA CLARA R. DE LA CRUZ' } }))
  assert.equal(readStaffRegistrationDraft(tab).details.full_name, 'MARIA CLARA R. DE LA CRUZ')
  assert.equal(readStaffRegistrationDraft(tab).step, 0)
  tab.setItem(key, '{malformed')
  assert.deepEqual(readStaffRegistrationDraft(tab), {})
  tab.setItem(key, JSON.stringify({ role: 'opd', step: 9, updatedAt: Date.now() - 25 * 60 * 60 * 1000 }))
  assert.deepEqual(readStaffRegistrationDraft(tab), {})
  assert.equal(tab.getItem(key), null)
})

test('disabled storage does not throw and success cleanup removes only the registration draft', async () => {
  const denied = { getItem() { throw new Error('Denied') }, setItem() { throw new Error('Denied') } }
  assert.deepEqual(readStaffRegistrationDraft(denied), {})
  assert.equal(saveStaffRegistrationDraft({ role: 'opd', details: {} }, denied), false)
  const tab = tabStorage()
  tab.setItem('unrelated', 'keep this')
  saveStaffRegistrationDraft({ role: 'opd', details: {} }, tab)
  // Node has no IndexedDB; clearing text must still succeed if photo cleanup fails.
  await clearStaffRegistrationDraft('test', tab).catch(() => {})
  assert.deepEqual(readStaffRegistrationDraft(tab), {})
  assert.equal(tab.getItem('unrelated'), 'keep this')
})
