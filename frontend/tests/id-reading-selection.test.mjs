import test from 'node:test'
import assert from 'node:assert/strict'
import { selectIdReading, staffNameBounds } from '../src/services/idOcrRuntime.js'

test('partial OCR results remain available when later passes fail or time out', () => {
  const readings = [{ fields: { firstName: 'MARIA', lastName: 'SAMPLE', birthDate: '' }, confidence: 85, text: 'MARIA SAMPLE' }]
  const best = selectIdReading(readings)
  assert.equal(best.fields.firstName, 'MARIA')
  assert.equal(best.fields.lastName, 'SAMPLE')
  assert.equal(best.fields.birthDate, '')
  assert.equal(best.passes, 1)
  assert.equal(selectIdReading([]), null)
})

test('incompatible names are flagged for review and never merged', () => {
  const result = selectIdReading([
    { fields: { firstName: 'MARIA', lastName: 'SAMPLE' }, confidence: 90 },
    { fields: { firstName: 'JUAN', lastName: 'OTHER', birthDate: '1990-01-01' }, confidence: 60 },
  ])
  assert.equal(result.fields.firstName, 'JUAN')
  assert.equal(result.fields.lastName, 'OTHER')
  assert.equal(result.fields.nameNeedsReview, true)
  assert.equal(result.fields.contactNumber, undefined)
})

test('blue printed staff names are isolated from dark card borders and the QR', () => {
  const width = 300, height = 500
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  for (let y = 325; y < 335; y++) for (let x = 45; x < 255; x++) {
    const i = (y * width + x) * 4
    data[i] = 80; data[i + 1] = 110; data[i + 2] = 160
  }
  const bounds = staffNameBounds({ data, width, height })
  assert(bounds.x > 20 && bounds.x < 45)
  assert(bounds.x + bounds.width > 255 && bounds.x + bounds.width < 280)
  assert(bounds.y < 325 && bounds.y + bounds.height > 335)
  assert.equal(staffNameBounds({ data: new Uint8ClampedArray(data.length).fill(255), width, height }), null)
})
