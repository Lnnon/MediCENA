import { loadLocalOcrEngine } from './localOcrEngine.js'

export async function createIdOcrWorker(logger = () => {}) {
  let createWorker
  try {
    ;({ createWorker } = await loadLocalOcrEngine())
  } catch (error) {
    throw new Error('The ID reader could not load. Check your connection, then choose Read Again or Read ID to retry. You can also enter the details manually.', { cause: error })
  }
  const base = `${import.meta.env?.BASE_URL || '/'}ocr`
  return createWorker('eng', 1, {
    workerPath: `${base}/worker.min.js`,
    corePath: `${base}/core`,
    langPath: `${base}/lang-lstm`,
    cachePath: 'medicena-ocr-lstm-v1',
    workerBlobURL: false,
    logger,
    errorHandler: () => {},
  })
}

export function splitStaffName(fullName) {
  const parts = fullName.trim().split(/\s+/).filter(Boolean)
  const comma = fullName.indexOf(',')
  let firstNameParts = parts
  let lastName = ''
  if (comma > 0) {
    lastName = fullName.slice(0, comma).trim()
    firstNameParts = fullName.slice(comma + 1).trim().split(/\s+/).filter(Boolean)
  } else if (parts.length > 1) {
    const surnameStart = parts.findIndex((part, index) =>
      index > 0 && index < parts.length - 1 && /^(de|dela|del|dos|san|santa|van|von)$/i.test(part))
    lastName = parts.splice(surnameStart === -1 ? parts.length - 1 : surnameStart).join(' ')
  }
  const middleInitial = firstNameParts.length > 1 && /^\p{L}\.?$/u.test(firstNameParts.at(-1))
    ? firstNameParts.pop().charAt(0).toUpperCase() : ''
  return { first_name: firstNameParts.join(' '), middle_initial: middleInitial, last_name: lastName }
}

export const ID_TYPES = [
  ['philid', 'National ID (PhilID)'],
  ['ephilid', 'ePhilID'],
  ['voter', "Voter's ID"],
  ['philhealth', 'PhilHealth ID'],
]

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
const printedPhilHealthNumber = /\b\d{2}\s*[-–—]\s*(?:\d\s*){8,9}[-–—]\s*\d\b/
const printedPhilHealthSex = /\b(FEMALE|MALE|BABAE|LALAKI)\b/i
const philHealthAddressWords = /\b(?:PHILHEALTH|HEALTH|INSURANCE|BARANGAY|BRGY|SUBDIVISION|PRK|PUROK|STREET|MUNICIPALITY|PROVINCE|CITY|ECONOMY)\b/i

export function parseIdDate(value) {
  const text = String(value || '').toUpperCase().replace(/,/g, ' ').trim()
  let year, month, day
  let match = text.match(/\b(19\d{2}|20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})\b/)
  if (match) [, year, month, day] = match
  else {
    match = text.match(/\b(\d{1,2})\s+([A-Z]{3,9})\s+(19\d{2}|20\d{2})\b/)
    if (match) { day = match[1]; month = MONTHS.indexOf(match[2].slice(0, 3)) + 1; year = match[3] }
    else {
      match = text.match(/\b([A-Z]{3,9})\s+(\d{1,2})\s+(19\d{2}|20\d{2})\b/)
      if (match) { month = MONTHS.indexOf(match[1].slice(0, 3)) + 1; day = match[2]; year = match[3] }
      else {
        match = text.match(/\b(\d{1,2})[-/.](\d{1,2})[-/.](19\d{2}|20\d{2})\b/)
        // An ambiguous numeric date is left for manual review.
        if (!match || (+match[1] <= 12 && +match[2] <= 12 && match[1] !== match[2])) return ''
        year = match[3]; month = +match[1] > 12 ? match[2] : match[1]; day = +match[1] > 12 ? match[1] : match[2]
      }
    }
  }
  const date = new Date(+year, +month - 1, +day)
  if (!month || date.getFullYear() !== +year || date.getMonth() !== +month - 1 || date.getDate() !== +day || date > new Date()) return ''
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function philHealthGivenNames(givenNames, middleName = '') {
  if (middleName) return { firstName: givenNames, middleName }
  const words = givenNames.trim().split(/\s+/).filter(Boolean)
  return words.length > 1
    ? { firstName: words.slice(0, -1).join(' '), middleName: words.at(-1) }
    : { firstName: givenNames, middleName: '' }
}

function readPhilHealthDetails(lines, cleanName) {
  const birthRows = lines.map((line) => {
    const birthDate = parseIdDate(line)
    const sex = line.match(printedPhilHealthSex)?.[1].toUpperCase()
    return birthDate && sex ? { birthDate, sex: ['FEMALE', 'BABAE'].includes(sex) ? 'Female' : 'Male' } : null
  })
  const numberRow = lines.findIndex((line) => printedPhilHealthNumber.test(line))
  const detectedBirth = birthRows.find(Boolean) || {}

  for (const [index, line] of lines.entries()) {
    const value = line.replace(printedPhilHealthNumber, '').replace(/^[\s|:;_*«»]+|[\s|:;_*«»]+$/g, '').trim()
    const nearNumber = numberRow >= 0 && index >= numberRow && index <= numberRow + 2
    const birth = birthRows[index + 1] || (nearNumber ? birthRows[index - 1] : null)
    if (!nearNumber && !birth) continue
    const parts = value.split(',').map((part) => cleanName(part.trim()))
    if (parts.length < 2 || parts.length > 3 || !parts.every((part) => /\p{L}/u.test(part)) ||
        philHealthAddressWords.test(value)) continue
    const [lastName, firstName, middleName = ''] = parts
    return { lastName, ...philHealthGivenNames(firstName, middleName), ...detectedBirth, ...birth }
  }
  return detectedBirth
}

export function parseGovernmentId(text, type) {
  const normalized = text
    .replace(/\bLAST\s+NAM[EL]\b/gi, 'Last Name')
    .replace(/\bGIVEN\s+NAM[EL]S?\b/gi, 'Given Names')
    .replace(/LAST\s*NAME\s*\/\s*APELYIDO/gi, 'Last Name')
    .replace(/GIVEN\s*NAMES?\s*\/\s*MGA PANGALAN/gi, 'Given Names')
    .replace(/MIDDLE\s*NAME\s*\/\s*GITNANG (?:APELYIDO|PANGALAN)/gi, 'Middle Name')
    .replace(/APELYIDO\s*\/\s*LAST NAME/gi, 'Last Name')
    .replace(/MGA PANGALAN\s*\/\s*GIVEN NAMES?/gi, 'Given Names')
    .replace(/GITNANG (?:APELYIDO|PANGALAN)\s*\/\s*MIDDLE NAME/gi, 'Middle Name')
    .replace(/PETSA NG KAPANGANAKAN\s*\/\s*DATE OF BIRTH/gi, 'Date of Birth')
    .replace(/KASARIAN\s*\/\s*SEX/gi, 'Sex')
  const lines = normalized.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const find = (labels) => {
    for (let i = 0; i < lines.length; i++) {
      const match = lines[i].match(new RegExp(`^(?:${labels})\\s*[:.\\-]?\\s*(.*)$`, 'i'))
      if (match) return match[1] || lines[i + 1] || ''
    }
    return ''
  }
  const cleanName = (value) => /^[\p{L} .'-]{1,150}$/u.test(value) && !/\b(?:name|names|pangalan|apelyido|birth|kasarian|republic|philippine|address|sex|nationality)\b/i.test(value) ? value : ''
  const nameLabels = 'last\\s*names?|sur\\s*name|first\\s*names?|given\\s*names?|middle\\s*name|mga pangalan|gitnang (?:pangalan|apelyido)|apelyido|pangalan'
  const findName = (labels) => {
    for (let index = 0; index < lines.length; index++) {
      const match = lines[index].match(new RegExp(`(?:^|\\b)(?:${labels})\\b\\s*[:.\\-]?\\s*(.*)$`, 'i'))
      if (!match) continue
      const candidate = match[1].split(new RegExp(`\\b(?:${nameLabels}|date of birth|sex|address)\\b`, 'i'))[0].trim()
      const inline = cleanName(candidate)
      if (inline) return inline
      // Combined headings are handled by their explicit column-order rule.
      if (match[1].trim() && !/^[\s|/,:;._-]{1,8}$/.test(match[1])) continue
      const next = cleanName(lines[index + 1] || '')
      if (next) return next
    }
    return ''
  }
  const result = {
    firstName: findName('given\\s*names?|first\\s*names?|mga pangalan|pangalan'),
    middleName: findName('middle\\s*name|gitnang (?:pangalan|apelyido)'),
    lastName: findName('last\\s*names?|sur\\s*name|apelyido'),
    birthDate: parseIdDate(find('date\\s*of\\s*birth\\b|birth\\s*date\\b|birthday\\b|d\\.?o\\.?b\\b\\.?|petsa ng kapanganakan\\b')),
    sex: '',
  }
  const sex = find('sex\\b|gender\\b|kasarian\\b').toUpperCase()
  if (/^(FEMALE|F|BABAE)\b/.test(sex)) result.sex = 'Female'
  if (/^(MALE|M|LALAKI)\b/.test(sex)) result.sex = 'Male'
  if (['philid', 'ephilid'].includes(type)) {
    // National ID labels occupy their own rows. OCR often adds stray marks
    // after those small labels; those marks are not inline patient names.
    const nationalLabel = (line) => {
      if (/middle\s*nam[el]|gitnang/i.test(line)) return 'middleName'
      if (/last\s*nam[el]|\bapelyido\b/i.test(line)) return 'lastName'
      if (/given\s*nam[el]s?|mga\s*pangalan|pangan\S*.*(?:cen|given)\s*name/i.test(line)) return 'firstName'
      if (/date\s*of\s*birth|petsa.*kapanganakan/i.test(line)) return 'birthDate'
      return ''
    }
    for (let index = 0; index < lines.length - 1; index++) {
      const key = nationalLabel(lines[index])
      if (!key) continue
      // Explicit colon-separated fields remain supported for digital layouts.
      if (lines[index].includes(':') && result[key]) continue
      const next = lines[index + 1]
      if (nationalLabel(next)) continue
      if (key === 'birthDate') {
        result.birthDate = parseIdDate(next) || result.birthDate
        continue
      }
      // Reject digit-bearing OCR noise before the value. Preserve mixed-case
      // names normally; when mixed-case fragments precede an uppercase value,
      // prefer the contiguous uppercase value printed on the card.
      const stripped = next.replace(/^[^\p{L}]+/u, '').trim()
      const words = stripped.split(/\s+/)
      const uppercaseTail = words.findIndex((word, wordIndex) => wordIndex > 0 && /^[\p{Lu}][\p{Lu}.'-]+$/u.test(word) && words.slice(0, wordIndex).every((prefix) => /^(?:[a-z]{1,2}|[A-Z][a-z])$/.test(prefix)))
      const candidate = uppercaseTail > 0 ? words.slice(uppercaseTail).join(' ') : stripped
      if (uppercaseTail > 0) result.nameNeedsReview = true
      result[key] = cleanName(candidate) || ''
    }
  }
  if (type === 'license') {
    // Some licenses group several labels above one value row rather than
    // printing a separate label/value pair for every field.
    for (let index = 0; index < lines.length - 1; index++) {
      const heading = lines[index]
      const value = lines[index + 1].replace(/^[^\p{L}\p{N}]+/u, '').trim()
      if (/last name.*first name.*middle name/i.test(heading)) {
        const names = value.split(',').map((part) => part.trim())
        if (names.length === 3 && names.every((name) => cleanName(name))) {
          result.lastName = cleanName(names[0]); result.firstName = cleanName(names[1]); result.middleName = cleanName(names[2])
        } else if (names.length === 2 && names.every((name) => cleanName(name))) {
          result.lastName = cleanName(names[0])
          const remaining = names[1].split(/\s+/)
          if (remaining.length > 1) {
            // This is a review suggestion, not a verified split: compound
            // first and middle names cannot be resolved from whitespace alone.
            result.firstName = remaining.slice(0, -1).join(' ')
            result.middleName = remaining.at(-1)
            result.nameNeedsReview = true
          } else result.firstName = names[1]
        } else if (!value.includes(',')) {
          const rows = lines.slice(index + 1, index + 4)
          if (rows.length === 3 && rows.every((name) => cleanName(name))) {
            [result.lastName, result.firstName, result.middleName] = rows
          }
        }
      }
      if (/sex/i.test(heading) && /(?:date of birth|birth date)/i.test(heading) && !/expir/i.test(heading)) {
        result.birthDate ||= parseIdDate(value)
        const token = value.match(/\b(MALE|FEMALE|M|F)\b/i)?.[1]?.toUpperCase()
        if (!result.sex && token) result.sex = ['F', 'FEMALE'].includes(token) ? 'Female' : 'Male'
      }
    }
  }
  // Licenses and some local IDs explicitly print surname, given names.
  if (['license', 'senior', 'philhealth', 'pwd', 'barangay'].includes(type) && !result.lastName && !result.firstName) {
    const fullName = find('name\\b|full name\\b')
    const parts = fullName.split(',').map((part) => part.trim())
    if (parts.length === 2) {
      result.lastName = cleanName(parts[0])
      if (type === 'philhealth') Object.assign(result, philHealthGivenNames(cleanName(parts[1]), result.middleName))
      else result.firstName = cleanName(parts[1])
    }
  }
  if (type !== 'passport' && !result.firstName && !result.lastName) {
    const fullName = (type === 'voter' && find("voter(?:['’]?s)?\\s*name\\b"))
      || find('(?:full|employee|cardholder)?\\s*name\\b')
    const parts = fullName.split(',').map((part) => part.trim())
    if (parts.length === 3 && parts.every((part) => cleanName(part))) {
      [result.lastName, result.firstName, result.middleName] = parts
    } else if (parts.length === 2 && parts.every((part) => cleanName(part))) {
      [result.lastName, result.firstName] = parts
      if (type === 'philhealth') Object.assign(result, philHealthGivenNames(result.firstName, result.middleName))
    } else if (cleanName(fullName) && fullName.trim().split(/\s+/).length >= 2) {
      const suggestion = splitStaffName(fullName)
      result.firstName = suggestion.first_name
      result.lastName = suggestion.last_name
      result.middleName = suggestion.middle_initial
      result.nameNeedsReview = true
    }
  }
  if (type === 'philhealth') {
    // Green PhilHealth cards print surname, given names and birth details
    // below the number, usually without field labels.
    const printed = readPhilHealthDetails(lines, cleanName)
    for (const [key, value] of Object.entries(printed)) result[key] ||= value
    const number = String(text || '').match(printedPhilHealthNumber)
    if (number) result.philHealthId = number[0].replace(/\D/g, '')
  }
  // Contact information comes only from explicit contact labels.
  const printedContact = find('contact(?: number| no\\.?)?\\b|mobile(?: number| no\\.?)?\\b|telephone\\b|tel\\b')
  const rawDigits = printedContact.replace(/[ ()-]/g, '')
  const digits = /^\+?639\d{9}$/.test(rawDigits) ? '0' + rawDigits.replace(/^\+?63/, '') : rawDigits
  result.contactNumber = /^\d{1,11}$/.test(digits) ? digits : ''
  return result
}

const staffPositionLine = /^(?:(?:administrative|medical|dental|health|nursing|laboratory|sanitation)\s+(?:officer|assistant|aide|technologist)|pharmacist|doctor|physician|dentist|nurse|midwife|opd personnel|(?:barangay|public) health (?:worker|nurse))(?:\s+(?:[IVX]{1,5}|\d{1,2}))?$/i
const staffOrganizationWords = /\b(?:name|office|department|republic|philippines|philippine|government|city|lucena|barangay|health|center|centre|public|identification|employee|staff|position|designation|administrative|officer|pharmacist|doctor|nurse|midwife|signature|validity|expiration)\b/i

function readStaffCardLayout(lines, cleanName) {
  const officeLine = lines.find((line) => /^c[i1l]ty\s+hea[li1]th\s+[o0]ff[i1l]ce\b/i.test(line) || /^(?:barangay|brgy\.?)\s+health\s+cent(?:er|re)\b/i.test(line)) || ''
  const office = officeLine && !/^city health office\b/i.test(officeLine)
    ? officeLine.replace(/^c[i1l]ty\s+hea[li1]th\s+[o0]ff[i1l]ce/i, 'City Health Office') : officeLine
  const position = lines.find((line) => staffPositionLine.test(line)) || ''
  // Lucena portrait cards print the name above an LC-prefixed number, often
  // with no field labels. The prefix and organization/title anchor the row;
  // headings and arbitrary unlabelled text must never become a person's name.
  for (const [index, line] of lines.entries()) {
    const localId = line.match(/\bL[ \t]*C[ \t:.-]*((?:[0-9OIl|][ \t]*){8,20})(?![A-Z0-9])/i)
    const choId = line.match(/\b(?:CHO|BHC)[-–—][A-Z0-9][A-Z0-9–—-]{1,78}\b/i)
    if (!localId && !choId) continue
    const identifier = localId ? `LC${localId[1].replace(/\s/g, '').toUpperCase().replace(/[O]/g, '0').replace(/[IL|]/g, '1')}` : choId[0].replace(/[–—]/g, '-')
    const result = { staff_id_number: identifier, office, position }
    if (!office && !position && !lines.some((row) => /\b(?:city government|city health|employee|staff)\b/i.test(row))) return result
    const beforeId = line.slice(0, (localId || choId).index).replace(/[|:;_-]+$/g, '').trim()
    const previous = lines[index - 1] || ''
    const previousTwo = lines[index - 2] || ''
    const endsWithInitial = (value) => /(?:^|\s)\p{L}\.?$/u.test(value)
    const candidates = [
      ...(beforeId && endsWithInitial(previous) ? [`${previous} ${beforeId}`] : []),
      ...(previous && endsWithInitial(previousTwo) ? [`${previousTwo} ${previous}`] : []),
      beforeId, previous,
    ]
    for (const value of candidates) {
      const candidate = value.replace(/^[\s|:;_*«»]+|[\s|:;_*«»]+$/g, '').trim()
      if (!/^[\p{L} ,.'-]{3,150}$/u.test(candidate) || staffOrganizationWords.test(candidate) || (endsWithInitial(candidate) && !candidate.includes(','))) continue
      const names = splitStaffName(candidate)
      if (!cleanName(names.first_name) || !cleanName(names.last_name) || names.last_name.length < 2) continue
      return { ...result, ...names, nameNeedsReview: true }
    }
    return result
  }
  return { office, position }
}

export function parseStaffId(text) {
  const lines = String(text || '').split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean)
  const headings = /^(?:(?:full|employee|first|given|middle|last|sur|family)\s*names?|name|(?:staff|employee)?\s*id(?:\s*(?:no\.?|number))?|office|unit|department|position|role|designation)\b/i
  const read = (labels) => {
    for (let index = 0; index < lines.length; index++) {
      const match = lines[index].match(new RegExp(`^(?:${labels})\\b\\s*[:.#-]?\\s*(.*)$`, 'i'))
      if (!match) continue
      if (match[1]) return match[1].trim()
      if (lines[index + 1] && !headings.test(lines[index + 1])) return lines[index + 1]
    }
    return ''
  }
  const parsed = parseGovernmentId(text, 'other')
  // A dedicated name reading may contain only the printed uppercase name.
  // Require a dotted middle initial and surname, and always flag the split
  // for review; arbitrary unlabelled multi-line text remains untrusted.
  const standaloneName = lines.length === 1 && /^[\p{Lu}][\p{Lu}'-]*(?: [\p{Lu}][\p{Lu}'-]*)* \p{Lu}\. [\p{Lu}][\p{Lu} '-]{1,}$/u.test(lines[0]) && !staffOrganizationWords.test(lines[0])
  const fullName = read('full\\s*name|employee\\s*name|cardholder\\s*name|name') || (standaloneName ? lines[0] : '')
  const suggested = splitStaffName(fullName)
  const name = (value) => /^[\p{L} .'-]{1,150}$/u.test(value || '') && !staffOrganizationWords.test(value) ? value : ''
  const layout = readStaffCardLayout(lines, name)
  const middle = name(parsed.middleName) || name(read('middle\\s*(?:name|initial)|m\\.?i\\.?'))
  const identifier = String(text || '').match(/\b((?:CHO|BHC)[-–—][A-Z0-9][A-Z0-9–—-]{1,78})\b/i)?.[1]?.replace(/[–—]/g, '-')
    || read('(?:staff|employee)\\s*(?:id|number|no\\.?)|id\\s*(?:no\\.?|number)?') || layout.staff_id_number || ''
  return {
    first_name: name(read('given\\s*names?|first\\s*names?')) || name(suggested.first_name) || name(parsed.firstName) || layout.first_name || '',
    middle_initial: (middle || suggested.middle_initial || layout.middle_initial || '').replace(/[^\p{L}]/gu, '').slice(0, 1).toUpperCase(),
    last_name: name(parsed.lastName) || name(suggested.last_name) || layout.last_name || '',
    staff_id_number: /^[A-Z0-9][A-Z0-9 /._-]{0,79}$/i.test(identifier) ? identifier : '',
    office: (read('office|unit|department') || layout.office || '').slice(0, 150),
    position: (read('position|role|designation') || layout.position || '').slice(0, 150),
    ...(parsed.nameNeedsReview || layout.nameNeedsReview || standaloneName ? { nameNeedsReview: true } : {}),
  }
}

export const OCR_FIELD_LABELS = { firstName: 'First Name', middleName: 'Middle Name', lastName: 'Last Name', contactNumber: 'Contact Number', birthDate: 'Birth Date', sex: 'Sex', philHealthId: 'PhilHealth Number' }
export function registrationValues(fields) {
  const { birthDate, ...values } = fields
  if (birthDate) {
    const [birthYear, birthMonth, birthDay] = birthDate.split('-')
    Object.assign(values, { birthYear, birthMonth, birthDay: String(Number(birthDay)) })
  }
  return values
}

export function hasIdFieldConflicts(form, fields) {
  const normalize = (value) => value.trim().toUpperCase().replace(/\s+/g, ' ')
  return Object.entries(registrationValues(fields)).some(([name, value]) => {
    const current = form.elements.namedItem(name)?.value
    return current && value && normalize(current) !== normalize(value)
  })
}

export function applyIdFields(form, fields, replaceExisting = false) {
  const applied = []
  const existingBirth = ['birthYear', 'birthMonth', 'birthDay'].some((name) => form.elements.namedItem(name)?.value)
  for (const [name, value] of Object.entries(registrationValues(fields))) {
    if (!value) continue
    if (!replaceExisting && existingBirth && ['birthYear', 'birthMonth', 'birthDay'].includes(name)) continue
    const control = form.elements.namedItem(name)
    if (!control || (!replaceExisting && control.value)) continue
    control.value = value
    const controls = control instanceof RadioNodeList ? [...control] : [control]
    controls.forEach((element) => {
      element.dispatchEvent(new Event('input', { bubbles: true }))
      element.dispatchEvent(new Event('change', { bubbles: true }))
      element.classList.add('id-autofilled')
    })
    applied.push(name)
  }
  return applied
}
