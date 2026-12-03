import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createWorker } from 'tesseract.js'
import { ID_TYPES, OCR_FIELD_LABELS, parseGovernmentId, parseStaffId, parseIdDate, registrationValues, applyIdFields, hasIdFieldConflicts } from '../src/services/idOcr.js'
import { rankIdReading, staffIdDetailsBounds } from '../src/services/idOcrRuntime.js'

test('conservative date parsing validates actual dates and rejects ambiguity', () => {
  assert.equal(parseIdDate('21 AUGUST 1995'), '1995-08-21')
  assert.equal(parseIdDate('August 21, 1995'), '1995-08-21')
  assert.equal(parseIdDate('1995/08/21'), '1995-08-21')
  assert.equal(parseIdDate('21/08/1995'), '1995-08-21')
  assert.equal(parseIdDate('03/04/1995'), '')
  assert.equal(parseIdDate('1995-02-31'), '')
  assert.equal(parseIdDate('2099-01-01'), '')
})

test('the BHC scanner offers exactly four ID types', () => {
  assert.deepEqual(ID_TYPES.map(([value]) => value), ['philid', 'ephilid', 'voter', 'philhealth'])
})

test('PhilHealth numbers are read only from a printed card number and can fill the membership field', () => {
  const fields = parseGovernmentId('PHILHEALTH\n98-76543210-1\nDE LOS REYES, ANA MARIA\nFEBRUARY 25, 1994 - FEMALE', 'philhealth')
  assert.equal(fields.philHealthId, '98765432101')
  assert.equal(parseGovernmentId('Contact Number: 09171234567', 'philhealth').philHealthId, undefined)
  assert.equal(parseGovernmentId('ID Number: 98-76543210-1', 'philid').philHealthId, undefined)
  globalThis.RadioNodeList = class extends Array {}
  const control = { value: '', dispatchEvent() {}, classList: { add() {} } }
  applyIdFields({ elements: { namedItem: name => name === 'philHealthId' ? control : undefined } }, fields)
  assert.equal(control.value, '98765432101')
  delete globalThis.RadioNodeList
})

test('ID parser never invents missing names, contact, civil status, or ID numbers', () => {
  const result = parseGovernmentId('Surname: SAMPLE\nGiven Names: TEST\nSex: F\nID Number: 123456789', 'passport')
  assert.equal(result.lastName, 'SAMPLE')
  assert.equal(result.firstName, 'TEST')
  assert.equal(result.sex, 'Female')
  assert.equal(result.birthDate, '')
  assert.equal(result.contactNumber, '')
  assert.equal('civilStatus' in result, false)
  assert.equal('idNumber' in result, false)
  assert.deepEqual(parseGovernmentId('REPUBLIC OF THE PHILIPPINES\nNO READABLE FIELDS', 'philid'), { firstName: '', middleName: '', lastName: '', birthDate: '', sex: '', contactNumber: '' })
})

test('license comma name and separate date form controls', () => {
  const result = parseGovernmentId('Name: SAMPLE, TEST DEMO\nDate of Birth: 1995-08-21\nSex: MALE', 'license')
  assert.equal(result.lastName, 'SAMPLE')
  assert.equal(result.firstName, 'TEST DEMO')
  const mapped = registrationValues(result)
  assert.equal(mapped.birthYear, '1995'); assert.equal(mapped.birthMonth, '08'); assert.equal(mapped.birthDay, '21')
})

test('birth date label variants map to registration date controls', () => {
  for (const label of ['Date of Birth', 'Birth Date', 'Birthdate', 'DOB', 'D.O.B.', 'Birthday']) {
    const result = parseGovernmentId(`${label}: 1995-08-21`, 'other')
    assert.equal(result.birthDate, '1995-08-21', label)
    assert.equal(registrationValues(result).birthMonth, '08')
  }
})

test('name labels handle fused words, reverse bilingual labels, and inline columns', () => {
  const fused = parseGovernmentId('FirstName: TEST\nMiddleName: D.\nLastName: SAMPLE', 'other')
  assert.equal(fused.firstName, 'TEST'); assert.equal(fused.middleName, 'D.'); assert.equal(fused.lastName, 'SAMPLE')
  const bilingual = parseGovernmentId('LAST NAME / APELYIDO\nSAMPLE\nGIVEN NAMES / MGA PANGALAN\nTEST', 'philid')
  assert.equal(bilingual.firstName, 'TEST'); assert.equal(bilingual.lastName, 'SAMPLE')
  const inline = parseGovernmentId('Last Name: SAMPLE First Name: TEST Middle Name: DEMO', 'other')
  assert.equal(inline.firstName, 'TEST'); assert.equal(inline.middleName, 'DEMO'); assert.equal(inline.lastName, 'SAMPLE')
})

test('unlabeled OCR fragments are not accepted as middle names', () => {
  assert.equal(parseGovernmentId('MI El\nUNREADABLE CARD TEXT', 'philid').middleName, '')
  assert.equal(parseGovernmentId('MIDDLE NAME - :\nSAMPLE', 'philid').middleName, 'SAMPLE')
})

test('national ID ignores label-line artifacts and reads following values', () => {
  const result = parseGovernmentId('A 1234 a APLNDO LAST NAME [=] [=] -\n11 Li SAMPLE\nMGA PANGAN. CEN NAME |\nTEST\nGITNANG APELVIDO MIDDLE NAME AI\nDEMO\nPETSA NG KAPANGANAKAN DATE OF BIRTH\nFebruary 25, 2004', 'ephilid')
  assert.equal(result.lastName, 'SAMPLE')
  assert.equal(result.firstName, 'TEST')
  assert.equal(result.middleName, 'DEMO')
  assert.equal(result.birthDate, '2004-02-25')
})

test('PhilID bilingual labels are interpreted without collecting ID numbers', () => {
  const result = parseGovernmentId('APELYIDO / LAST NAME\nSAMPLE\nMGA PANGALAN / GIVEN NAMES\nTEST\nGITNANG APELYIDO / MIDDLE NAME\nDEMO\nPETSA NG KAPANGANAKAN / DATE OF BIRTH\n21 AUGUST 1995\nKASARIAN / SEX\nBABAE', 'philid')
  assert.deepEqual(result, { firstName: 'TEST', middleName: 'DEMO', lastName: 'SAMPLE', birthDate: '1995-08-21', sex: 'Female', contactNumber: '' })
})

test('voter ID reads printed name, date of birth, and sex', () => {
  const sample = 'COMMISSION ON ELECTIONS\nVoter’s Name: DE LOS REYES, ANA MARIA, CRUZ\nDate of Birth: 25 FEBRUARY 1994\nSex: Female\nVIN: 0000-0000A-A000ABC'
  assert.deepEqual(parseGovernmentId(sample, 'voter'), {
    firstName: 'ANA MARIA', middleName: 'CRUZ', lastName: 'DE LOS REYES',
    birthDate: '1994-02-25', sex: 'Female', contactNumber: '',
  })
  assert.equal(parseGovernmentId('Voter Name: ANA MARIA DE LOS REYES', 'voter').nameNeedsReview, true)
})

test('PhilHealth cards with unlabeled names and birth details use the printed card order', () => {
  const result = parseGovernmentId('PHILHEALTH\n98-76543210-1\nDE LOS REYES, ANA MARIA\nFEBRUARY 25, 1994 - FEMALE\nPRK. SUBDIVISION, BARANGAY,\nCITY HERE', 'philhealth')
  assert.deepEqual(result, { firstName: 'ANA', middleName: 'MARIA', lastName: 'DE LOS REYES', birthDate: '1994-02-25', sex: 'Female', philHealthId: '98765432101', contactNumber: '' })
})

test('PhilHealth comma names place the final given-name word in the middle-name field', () => {
  for (const [name, firstName, middleName, lastName] of [
    ['PRIO, GERALD SAYAT', 'GERALD', 'SAYAT', 'PRIO'],
    ['JARABESE, JOHN LENNON DALIMOT', 'JOHN LENNON', 'DALIMOT', 'JARABESE'],
    ['DE LA CRUZ, MARIA CLARA REYES', 'MARIA CLARA', 'REYES', 'DE LA CRUZ'],
    ['SANTOS, JUAN', 'JUAN', '', 'SANTOS'],
    ['JARABESE, JOHN LENNON, DALIMOT', 'JOHN LENNON', 'DALIMOT', 'JARABESE'],
  ]) {
    for (const text of [`12-345678901-2\n${name}\nFEBRUARY 25, 1994 - MALE`, `Name: ${name}\nDate of Birth: 1994-02-25`]) {
      const result = parseGovernmentId(text, 'philhealth')
      assert.equal(result.firstName, firstName, name)
      assert.equal(result.middleName, middleName, name)
      assert.equal(result.lastName, lastName, name)
    }
  }
  const explicit = parseGovernmentId('First Name: JOHN LENNON\nMiddle Name: DALIMOT\nLast Name: JARABESE', 'philhealth')
  assert.equal(explicit.firstName, 'JOHN LENNON')
  assert.equal(explicit.middleName, 'DALIMOT')
})

test('PhilHealth cropping may omit the number but must retain the name and dated sex line', () => {
  const result = parseGovernmentId('SANTOS, JUAN\n25 FEBRUARY 1994 MALE\nCITY HERE', 'philhealth')
  assert.equal(result.firstName, 'JUAN')
  assert.equal(result.lastName, 'SANTOS')
  assert.equal(result.birthDate, '1994-02-25')
  assert.equal(result.sex, 'Male')
  assert.equal(parseGovernmentId('SANTOS, JUAN\n25 FEBRUARY 1994 MALE', 'other').firstName, '')
  assert.equal(parseGovernmentId('98-76543210-1\nPUROK A, BARANGAY B\nFORMAL ECONOMY', 'philhealth').firstName, '')
  assert.equal(parseGovernmentId('SANTOS, JUAN', 'philhealth').firstName, '')
})

test('PhilHealth readings keep valid birth details even when a name is unreadable', () => {
  const result = parseGovernmentId('PHILHEALTH\n12-345678901-2\n[unreadable portrait text]\nFEBRUARY 25, 1994 - FEMALE', 'philhealth')
  assert.equal(result.firstName, '')
  assert.equal(result.lastName, '')
  assert.equal(result.birthDate, '1994-02-25')
  assert.equal(result.sex, 'Female')
  assert.equal(result.philHealthId, '123456789012')
})

test('PhilHealth name rows tolerate OCR punctuation next to a printed number and birth line', () => {
  const result = parseGovernmentId('12-345678901-2\n| DE LOS REYES, ANA MARIA :\nFEBRUARY 25, 1994 - FEMALE', 'philhealth')
  assert.equal(result.lastName, 'DE LOS REYES')
  assert.equal(result.firstName, 'ANA')
  assert.equal(result.middleName, 'MARIA')
  assert.equal(result.birthDate, '1994-02-25')
})

test('license grouped headings and comma-delimited names are read conservatively', () => {
  const result = parseGovernmentId('Last Name, First Name, Middle Name\nSAMPLE, TEST, DEMO\nNationality Sex Date of Birth Weight Height\nPHL F 1995/08/21 60 1.65', 'license')
  assert.deepEqual(result, { firstName: 'TEST', middleName: 'DEMO', lastName: 'SAMPLE', birthDate: '1995-08-21', sex: 'Female', contactNumber: '' })
})

test('license OCR noise and one-comma names produce explicitly unconfirmed suggestions', () => {
  const result = parseGovernmentId('_ Last Name. First Name. Middle Name\n-« SAMPLE, TEST DEMO\nNationality Sex Date of Birth Weight (kg) Height(m)\nPHL M 2004/02/25 45 1.58', 'license')
  assert.equal(result.lastName, 'SAMPLE')
  assert.equal(result.firstName, 'TEST')
  assert.equal(result.middleName, 'DEMO')
  assert.equal(result.nameNeedsReview, true)
  assert.equal(result.birthDate, '2004-02-25')
})

test('autofill preserves manual values and complete existing birth-date controls', () => {
  globalThis.RadioNodeList = class extends Array {}
  const values = Object.fromEntries(['firstName', 'middleName', 'lastName', 'birthMonth', 'birthDay', 'birthYear', 'sex'].map((name) => [name, { value: '', dispatchEvent() {}, classList: { add() {} } }]))
  values.firstName.value = 'Manual'; values.birthYear.value = '1980'
  const form = { elements: { namedItem: (name) => values[name] } }
  const fields = { firstName: 'READ', lastName: 'SAMPLE', birthDate: '1995-08-21', sex: 'Female', contactNumber: '' }
  assert.equal(hasIdFieldConflicts(form, fields), true)
  assert.equal(hasIdFieldConflicts(form, { firstName: ' manual ', birthDate: '1980-08-21' }), false)
  assert.equal(hasIdFieldConflicts(form, { birthDate: '1995-08-21' }), true)
  applyIdFields(form, fields)
  assert.equal(values.firstName.value, 'Manual'); assert.equal(values.lastName.value, 'SAMPLE')
  assert.equal(values.birthYear.value, '1980'); assert.equal(values.birthMonth.value, '')
  applyIdFields(form, fields, true)
  assert.equal(values.firstName.value, 'READ'); assert.equal(values.birthMonth.value, '08')
  delete globalThis.RadioNodeList
})

test('actual local Tesseract reads the clearly labeled synthetic image fixture', { timeout: 120000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const worker = await createWorker('eng', 1, { langPath: path.join(root, 'public/ocr/lang'), cacheMethod: 'none' })
  try {
    const { data } = await worker.recognize(path.join(root, 'tests/fixtures/synthetic-id.png'))
    const result = parseGovernmentId(data.text, 'philid')
    assert.equal(result.firstName, 'TEST')
    assert.equal(result.lastName, 'SAMPLE')
    assert.equal(result.birthDate, '1995-08-21')
    assert.equal(result.sex, 'Female')
  } finally { await worker.terminate() }
})

test('staff IDs read label/value rows and preserve compound names', () => {
  const result = parseStaffId('CITY HEALTH OFFICE\nEmployee ID\nCHO-LUCENA-001\nFirst Name\nMARIA CLARA\nMiddle Name\nREYES\nLast Name\nDE LA CRUZ\nOffice\nLucena Health Office\nPosition\nPharmacist')
  assert.equal(result.first_name, 'MARIA CLARA')
  assert.equal(result.middle_initial, 'R')
  assert.equal(result.last_name, 'DE LA CRUZ')
  assert.equal(result.staff_id_number, 'CHO-LUCENA-001')
  assert.equal(result.office, 'Lucena Health Office')
  assert.equal(result.position, 'Pharmacist')
})

test('staff full-name initials do not get duplicated into the first name', () => {
  const result = parseStaffId('Name: SAMPLE, MARIA R.\nStaff ID: CHO-001\nOffice: City Health Office')
  assert.equal(result.first_name, 'MARIA')
  assert.equal(result.middle_initial, 'R')
  assert.equal(result.last_name, 'SAMPLE')
  assert.equal(result.staff_id_number, 'CHO-001')
})

test('empty staff fields do not consume the following field label', () => {
  const result = parseStaffId('Office\nPosition: Doctor\nStaff ID\nFirst Name: JUAN\nLast Name: SAMPLE')
  assert.equal(result.office, '')
  assert.equal(result.staff_id_number, '')
  assert.equal(result.first_name, 'JUAN')
  assert.equal(result.position, 'Doctor')
})

test('Lucena portrait staff cards read unlabelled names, LC numbers, office, and job titles', () => {
  const result = parseStaffId('REPUBLIC OF THE PHILIPPINES\nCITY GOVERNMENT OF LUCENA\nMARIA CLARA R. DE LA CRUZ\nLC20260000123456\nAdministrative Officer IV\nCity Health Office\nBAGONG LUCENA')
  assert.deepEqual(result, { first_name: 'MARIA CLARA', middle_initial: 'R', last_name: 'DE LA CRUZ', staff_id_number: 'LC20260000123456', office: 'City Health Office', position: 'Administrative Officer IV', nameNeedsReview: true })
})

test('unlabelled staff names can wrap above or alongside their printed number', () => {
  for (const rows of [
    'MARIA CLARA R.\nDE LA CRUZ\nLC20260000123456',
    'MARIA CLARA R.\nDE LA CRUZ LC20260000123456',
    'DE LA CRUZ, MARIA CLARA R.\nLC20260000123456',
  ]) {
    const result = parseStaffId(`${rows}\nCity Health Office`)
    assert.equal(result.first_name, 'MARIA CLARA', rows)
    assert.equal(result.middle_initial, 'R', rows)
    assert.equal(result.last_name, 'DE LA CRUZ', rows)
    assert.equal(result.nameNeedsReview, true)
  }
})

test('staff ID OCR normalizes numeric-letter confusions only after the LC prefix', () => {
  const result = parseStaffId('MARIA CLARA R. DE LA CRUZ\nLC2O26OOO0123456\nAdministrative Officer IV\nClty HeaIth Offlce')
  assert.equal(result.staff_id_number, 'LC20260000123456')
  assert.equal(result.office, 'City Health Office')
  assert.equal(result.first_name, 'MARIA CLARA')
  assert.equal(result.nameNeedsReview, true)
})

test('staff organization headings and titles are never suggested as a person name', () => {
  for (const prefix of ['REPUBLIC OF THE PHILIPPINES\nCITY GOVERNMENT OF LUCENA', 'Administrative Officer IV', 'CITY HEALTH OFFICE']) {
    const result = parseStaffId(`${prefix}\nLC20260000123456\nCity Health Office`)
    assert.equal(result.first_name, '', prefix)
    assert.equal(result.last_name, '', prefix)
    assert.equal(result.staff_id_number, 'LC20260000123456')
  }
  const unanchored = parseStaffId('MARIA CLARA R. DE LA CRUZ\nUNREADABLE PHOTO TEXT')
  assert.equal(unanchored.first_name, '')
  assert.equal(unanchored.staff_id_number, '')
})

test('portrait staff detail crops include the lower text band without cropping landscape IDs', () => {
  assert.deepEqual(staffIdDetailsBounds({ width: 600, height: 1000 }), { x: 18, y: 560, width: 564, height: 330 })
  assert.equal(staffIdDetailsBounds({ width: 1600, height: 1000 }), null)
  assert.equal(staffIdDetailsBounds({ width: 200, height: 1000 }), null)
})

test('actual local Tesseract reads the unlabelled portrait staff-card text band', { timeout: 120000 }, async () => {
  const root = fileURLToPath(new URL('../', import.meta.url))
  const worker = await createWorker('eng', 1, { langPath: path.join(root, 'public/ocr/lang'), cacheMethod: 'none' })
  try {
    const bounds = staffIdDetailsBounds({ width: 540, height: 860 })
    const rectangle = { left: Math.round(bounds.x), top: Math.round(bounds.y), width: Math.round(bounds.width), height: Math.round(bounds.height) }
    await worker.setParameters({ tessedit_pageseg_mode: '6', user_defined_dpi: '300' })
    const { data } = await worker.recognize(path.join(root, 'tests/fixtures/synthetic-staff-id.png'), { rectangle })
    const fields = parseStaffId(data.text)
    assert.equal(fields.first_name, 'MARIA CLARA')
    assert.equal(fields.middle_initial, 'R')
    assert.equal(fields.last_name, 'DE LA CRUZ')
    assert.equal(fields.staff_id_number, 'LC20260000123456')
    assert.equal(fields.office, 'City Health Office')
    assert.equal(fields.position, 'Administrative Officer IV')
  } finally { await worker.terminate() }
})

test('printed full names are suggestions that require review', () => {
  const result = parseGovernmentId('Full Name: MARIA CLARA DE LA CRUZ', 'senior')
  assert.equal(result.firstName, 'MARIA CLARA')
  assert.equal(result.lastName, 'DE LA CRUZ')
  assert.equal(result.nameNeedsReview, true)
})

test('a name-only staff reading preserves a compound first name and requires review', () => {
  const fields = parseStaffId('ANA TERESA R. SAMPLE')
  assert.equal(fields.first_name, 'ANA TERESA')
  assert.equal(fields.middle_initial, 'R')
  assert.equal(fields.last_name, 'SAMPLE')
  assert.equal(fields.staff_id_number, '')
  assert.equal(fields.office, '')
  assert.equal(fields.nameNeedsReview, true)
})

test('BHC staff cards connect the printed name, BHC number, office and public-health role', () => {
  const fields = parseStaffId('ANA TERESA R. SAMPLE\nBHC-2026-00123\nPublic Health Nurse\nBarangay Health Center\nBarangay Example')
  assert.equal(fields.first_name, 'ANA TERESA')
  assert.equal(fields.middle_initial, 'R')
  assert.equal(fields.last_name, 'SAMPLE')
  assert.equal(fields.staff_id_number, 'BHC-2026-00123')
  assert.equal(fields.office, 'Barangay Health Center')
  assert.equal(fields.position, 'Public Health Nurse')
})

test('a heading or an isolated incomplete name does not become staff details', () => {
  for (const text of ['PUBLIC HEALTH NURSE', 'BARANGAY HEALTH CENTER', 'ANA TERESA R.', 'CITY R. HEALTH', 'UNREADABLE PHOTO TEXT']) {
    assert.equal(parseStaffId(text).first_name, '', text)
    assert.equal(parseStaffId(text).last_name, '', text)
  }
})

test('sex reaches review/autofill and only labeled phone numbers are extracted', () => {
  assert.equal(OCR_FIELD_LABELS.sex, 'Sex')
  const result = parseGovernmentId('Sex: F\nContact Number: +63 917 123 4567\nID Number: 1234567890', 'other')
  assert.equal(result.sex, 'Female')
  assert.equal(result.contactNumber, '09171234567')
  assert.equal(parseGovernmentId('ID Number: 09171234567', 'other').contactNumber, '')
})

test('reading selection values complete names above unrelated extra fields', () => {
  assert(rankIdReading({ firstName: 'TEST', lastName: 'SAMPLE' }, 75) > rankIdReading({ firstName: 'TEST', sex: 'Male', contactNumber: '09171234567' }, 95))
})
