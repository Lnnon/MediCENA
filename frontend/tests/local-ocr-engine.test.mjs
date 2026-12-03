import test from 'node:test'
import assert from 'node:assert/strict'
import { createLocalOcrLoader } from '../src/services/localOcrEngine.js'

function browser() {
  const scripts = []
  const environment = {
    setTimeout, clearTimeout,
    document: {
      createElement: () => ({ remove() { this.removed = true } }),
      head: { append(script) { scripts.push(script) } },
    },
  }
  return { environment, scripts }
}

test('concurrent ID scans share a local script load outside the Vite dependency cache', async () => {
  const { environment, scripts } = browser()
  const load = createLocalOcrLoader(environment)
  const first = load(), second = load()
  assert.equal(scripts.length, 1)
  assert.equal(scripts[0].src, '/ocr/tesseract.min.js')
  const engine = { createWorker() {} }
  environment.Tesseract = engine
  scripts[0].onload()
  assert.equal(await first, engine)
  assert.equal(await second, engine)
})

test('a failed download can be retried without refreshing the registration form', async () => {
  const { environment, scripts } = browser()
  const load = createLocalOcrLoader(environment)
  const first = load()
  scripts[0].onerror()
  await assert.rejects(first, /could not be downloaded/)
  assert.equal(scripts[0].removed, true)
  const second = load()
  assert.equal(scripts[1].src, '/ocr/tesseract.min.js?retry=1')
  environment.Tesseract = { createWorker() {} }
  scripts[1].onload()
  assert.equal(await second, environment.Tesseract)
  await load()
  assert.equal(scripts.length, 2)
})

test('an invalid script does not leave the reader permanently unavailable', async () => {
  const { environment, scripts } = browser()
  const load = createLocalOcrLoader(environment)
  const first = load()
  scripts[0].onload()
  await assert.rejects(first, /did not load/)
  const second = load()
  environment.Tesseract = { createWorker() {} }
  scripts[1].onload()
  assert.equal(await second, environment.Tesseract)
})

test('a deployment under a URL prefix loads its own local script', async () => {
  const { environment, scripts } = browser()
  const load = createLocalOcrLoader(environment, '/medicena')
  const result = load()
  assert.equal(scripts[0].src, '/medicena/ocr/tesseract.min.js')
  environment.Tesseract = { createWorker() {} }
  scripts[0].onload()
  await result
})
