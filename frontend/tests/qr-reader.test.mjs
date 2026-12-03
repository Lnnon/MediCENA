import test from 'node:test'
import assert from 'node:assert/strict'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { QRCodeSVG } from 'qrcode.react'
import { createQrDetector, decodeQrPixels, qrCameraAttempt, qrCameraRegion, qrPhotoRegions, readQrCameraFrame } from '../src/services/qrReader.js'
import { createQrDecoder } from '../src/services/qrDecoder.js'
import { prepareQrCamera } from '../src/services/qrCamera.js'

function stubPhoto({ inverted = false, landscape = false } = {}) {
  const svg = renderToStaticMarkup(createElement(QRCodeSVG, { value: 'REF-000153', marginSize: 4 }))
  const side = Number(svg.match(/viewBox="0 0 (\d+)/)[1])
  const path = svg.match(/fill="#000000" d="([^"]+)"/)[1]
  const width = landscape ? 900 : 450, height = landscape ? 450 : 900
  const data = new Uint8ClampedArray(width * height * 4).fill(255)
  const scale = 5, left = Math.floor((width - side * scale) / 2), top = Math.floor((height - side * scale) / 2)
  const fill = (x, y, shade) => {
    const i = (y * width + x) * 4
    data[i] = shade; data[i + 1] = shade; data[i + 2] = shade
  }
  if (inverted) for (let y = top; y < top + side * scale; y++) for (let x = left; x < left + side * scale; x++) fill(x, y, 0)
  for (const [, x, y, run] of path.matchAll(/M(\d+)[, ]+(\d+)\s*h(\d+)v1H\d+z/g)) {
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < Number(run) * scale; dx++) fill(left + Number(x) * scale + dx, top + Number(y) * scale + dy, inverted ? 255 : 0)
  }
  return { data, width, height }
}

test('the scanner decodes the same QR format printed on referral stubs inside a phone photo', () => {
  const image = stubPhoto()
  assert.equal(decodeQrPixels(image.data, image.width, image.height), 'REF-000153')
})

test('landscape and inverted referral QR images remain readable', () => {
  for (const options of [{ landscape: true }, { inverted: true }]) {
    const image = stubPhoto(options)
    assert.equal(decodeQrPixels(image.data, image.width, image.height), 'REF-000153')
  }
})

test('a blank image never becomes a referral lookup', () => {
  assert.equal(decodeQrPixels(new Uint8ClampedArray(200 * 200 * 4).fill(255), 200, 200), null)
})

test('photo crops cover portrait/landscape stubs and stay within the original photo', () => {
  for (const [width, height] of [[3000, 4000], [4000, 2000], [1000, 1000]]) {
    const regions = qrPhotoRegions(width, height)
    assert.deepEqual(regions[0], { x: 0, y: 0, width, height })
    for (const region of regions) {
      assert(region.x >= 0 && region.y >= 0)
      assert(region.x + region.width <= width && region.y + region.height <= height)
    }
  }
})

test('the live center crop keeps small QR modules at their camera resolution', () => {
  const crop = qrCameraRegion(3840, 2160)
  assert.equal(crop.width, crop.height)
  assert.equal(crop.x + crop.width / 2, 1920)
  assert.equal(crop.y + crop.height / 2, 1080)
  assert(1000 / crop.width > 900 / 3840 * 2)
})

test('native mobile QR detection uses the video source and honors cancellation', async () => {
  const source = {}
  let calls = 0
  const environment = { BarcodeDetector: class {
    constructor(options) { assert.deepEqual(options.formats, ['qr_code']) }
    async detect(image) { calls++; assert.equal(image, source); return [{ rawValue: 'REF-000153' }] }
  } }
  const detector = createQrDetector(environment)
  assert.equal(await readQrCameraFrame(source, 1920, 1080, { detector }), 'REF-000153')
  const controller = new AbortController()
  controller.abort()
  assert.equal(await readQrCameraFrame(source, 1920, 1080, { detector, signal: controller.signal }), null)
  assert.equal(calls, 1)
})

test('an absent or unsupported native scanner still allows the software decoder', () => {
  assert.equal(createQrDetector({}), null)
  assert.equal(createQrDetector({ BarcodeDetector: class { constructor() { throw new Error('Unsupported') } } }), null)
})

test('QR camera requests autofocus only when supported and tolerates rejected controls', async () => {
  const constraints = []
  const track = { getCapabilities: () => ({ focusMode: ['continuous'], zoom: { min: 1, max: 4, step: .1 }, torch: true }),
    getSettings: () => ({ zoom: 2 }), applyConstraints: async value => { constraints.push(value) } }
  const controls = await prepareQrCamera(track)
  assert.deepEqual(constraints, [{ advanced: [{ focusMode: 'continuous' }] }])
  assert.equal(controls.currentZoom, 2)
  assert.equal(controls.torch, true)
  assert.equal((await prepareQrCamera({})).zoom, null)
  assert.equal((await prepareQrCamera({ ...track, applyConstraints: async () => { throw new Error('Device rejected focus') } })).torch, true)
})

test('live scanning starts with a lighter pass but retains detail, off-center and inverted recovery', () => {
  const attempts = Array.from({ length: 4 }, (_, frame) => qrCameraAttempt(3840, 2160, frame))
  assert(attempts[0].limit ** 2 < 1000 ** 2 / 2)
  assert(attempts.some(({ limit, region }) => limit >= 1000 && region.width === region.height))
  assert(attempts.some(({ region }) => region.width === 3840 && region.height === 2160))
  assert(attempts.some(({ inversionAttempts }) => inversionAttempts === 'attemptBoth'))
  const inverted = stubPhoto({ inverted: true })
  assert.equal(decodeQrPixels(inverted.data, inverted.width, inverted.height, attempts[3]), 'REF-000153')
})

test('worker decoding reads the actual stub payload without duplicating the image buffer', async () => {
  let sent
  const worker = {
    postMessage(message, transfer) {
      sent = { message, transfer }
      queueMicrotask(() => this.onmessage({ data: {
        id: message.id, code: decodeQrPixels(message.pixels, message.width, message.height, message.options),
      } }))
    }, terminate() {},
  }
  const decoder = createQrDecoder({ createWorker: () => worker })
  const image = stubPhoto()
  assert.equal(await decoder.decode(image, { inversionAttempts: 'dontInvert' }), 'REF-000153')
  assert.equal(sent.transfer[0], image.data.buffer)
  decoder.dispose()
})

test('an unavailable or crashed worker keeps the next QR scan usable', async () => {
  const unavailable = createQrDecoder({ createWorker() { throw new Error('Worker blocked') } })
  const image = stubPhoto()
  assert.equal(await unavailable.decode(image), 'REF-000153')
  unavailable.dispose()
  const worker = { postMessage() { queueMicrotask(() => this.onerror()) }, terminate() {} }
  const decoder = createQrDecoder({ createWorker: () => worker })
  assert.equal(await decoder.decode(image), null)
  assert.equal(await decoder.decode(image), 'REF-000153')
  decoder.dispose()
})

test('closing or aborting the scanner cancels an in-flight decode and cannot return a late result', async () => {
  let terminated = 0
  const worker = { postMessage() {}, terminate() { terminated++ } }
  const decoder = createQrDecoder({ createWorker: () => worker })
  const controller = new AbortController()
  const request = decoder.decode(stubPhoto(), {}, controller.signal)
  controller.abort()
  assert.equal(await request, null)
  assert.equal(terminated, 1)
  decoder.dispose()
  assert.equal(await decoder.decode(stubPhoto()), null)
})
