import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeTextPayload, shouldUppercaseField } from '../src/services/textCase.js'

test('record names and nested narrative fields are uppercase without altering credentials or choices', () => {
  const original = {
    first_name: 'John Lennon', middle_name: 'Dalimot', last_name: 'Jarabese',
    user: { first_name: 'Maria', email: 'Maria.Ramos@example.test', username: 'Maria.Ramos', password: 'KeepMyCase!7' },
    dependent_information: { first_name: 'Juan', middle_name: 'Dela Cruz', sex: 'Male' },
    prescriptions: [{ medicine_name: 'Amoxicillin', dosage: 'tablet', dose: '5 ML', frequency: 'TWICE DAILY', instructions: 'After meals' }],
    notes: 'Review on Monday', barangay: 'Cotta', position: 'Doctor', role: 'doctor',
    date_of_birth: '1995-08-21', is_active: true, quantity: 2, unknown: 'Keep as is',
  }
  const result = normalizeTextPayload(original)
  assert.deepEqual([result.first_name, result.middle_name, result.last_name], ['JOHN LENNON', 'DALIMOT', 'JARABESE'])
  assert.equal(result.user.first_name, 'MARIA')
  for (const key of ['email', 'username', 'password']) assert.equal(result.user[key], original.user[key])
  assert.deepEqual(result.dependent_information, { first_name: 'JUAN', middle_name: 'DELA CRUZ', sex: 'Male' })
  assert.deepEqual(result.prescriptions, [{ medicine_name: 'Amoxicillin', dosage: 'tablet', dose: '5 ML', frequency: 'TWICE DAILY', instructions: 'AFTER MEALS' }])
  for (const key of ['barangay', 'position', 'role', 'date_of_birth', 'is_active', 'quantity', 'unknown']) assert.equal(result[key], original[key])
  assert.equal(result.notes, 'REVIEW ON MONDAY')
  assert.equal(original.first_name, 'John Lennon')
})

test('multipart registration preserves photos, filenames, passwords and repeated entries', async () => {
  const form = new FormData()
  form.append('first_name', 'Gerald')
  form.append('middle_initial', 's')
  form.append('password', 'CaseSensitive!7')
  form.append('role', 'bhc')
  form.append('face_photo', new Blob(['photo bytes'], { type: 'image/jpeg' }), 'MyFace.jpg')
  form.append('notes', 'First note')
  form.append('notes', 'Second note')
  const result = normalizeTextPayload(form)
  assert.equal(result.get('first_name'), 'GERALD')
  assert.equal(result.get('middle_initial'), 'S')
  assert.equal(result.get('password'), 'CaseSensitive!7')
  assert.equal(result.get('role'), 'bhc')
  assert.equal(result.get('face_photo').name, 'MyFace.jpg')
  assert.equal(await result.get('face_photo').text(), 'photo bytes')
  assert.deepEqual(result.getAll('notes'), ['FIRST NOTE', 'SECOND NOTE'])
  assert.equal(form.get('first_name'), 'Gerald')
})

const field = (options = {}) => ({ tagName: 'INPUT', type: 'text', name: '', id: '', autocomplete: '',
  getAttribute: () => null, closest: () => null, ...options })

test('field policy covers regular text and protects revealed passwords, credentials and selected option values', () => {
  for (const options of [{ name: 'firstName' }, { name: 'middle_name' }, { type: 'search' }, { tagName: 'TEXTAREA' }]) {
    assert.equal(shouldUppercaseField(field(options)), true)
  }
  for (const options of [
    { name: 'username' }, { id: 'user-id' }, { name: 'confirm_password' }, { name: 'code' },
    { autocomplete: 'section-login username' }, { autocomplete: 'new-password' },
    { type: 'email' }, { type: 'url' }, { type: 'password' }, { type: 'hidden' }, { type: 'date' }, { type: 'file' },
    { closest: () => ({}) }, { getAttribute: () => 'combobox' }, { disabled: true }, { readOnly: true },
  ]) assert.equal(shouldUppercaseField(field(options)), false, JSON.stringify(options))
  assert.equal(shouldUppercaseField(null), false)
  assert.equal(shouldUppercaseField({}), false)
})
