import { decodeQrPixels } from './qrPixels.js'
import { createQrDecoder } from './qrDecoder.js'
export { decodeQrPixels } from './qrPixels.js'

export function qrPhotoRegions(width, height) {
  const full = { x: 0, y: 0, width, height }
  const side = Math.min(width, height)
  const regions = [full]
  // A phone photo often includes the whole stub, screen borders and controls.
  // Overlapping square regions keep the printed QR large enough to decode.
  if (height > width * 1.2) {
    for (const fraction of [.5, 0, 1]) regions.push({ x: 0, y: Math.round((height - side) * fraction), width: side, height: side })
  } else if (width > height * 1.2) {
    for (const fraction of [.5, 0, 1]) regions.push({ x: Math.round((width - side) * fraction), y: 0, width: side, height: side })
  }
  regions.push({ x: width * .18, y: height * .18, width: width * .64, height: height * .64 })
  // Preserve the QR's modules when it occupies only a small part of a stub photo.
  const tile = side * .6
  for (const y of [.5, 0, 1]) for (const x of [.5, 0, 1]) {
    regions.push({ x: (width - tile) * x, y: (height - tile) * y, width: tile, height: tile })
  }
  return regions
}

export function createQrDetector(environment = globalThis) {
  if (typeof environment.BarcodeDetector !== 'function') return null
  try { return new environment.BarcodeDetector({ formats: ['qr_code'] }) }
  catch { return null }
}

async function detectNativeQr(source, detector, signal) {
  if (!detector || signal?.aborted) return null
  try {
    const codes = await detector.detect(source)
    return signal?.aborted ? null : codes.find((code) => code.rawValue)?.rawValue || null
  } catch {
    return null // A browser may expose the API without a working QR implementation.
  }
}

export function qrCameraRegion(width, height) {
  const side = Math.min(width, height) * .64
  return { x: (width - side) / 2, y: (height - side) / 2, width: side, height: side }
}

export function qrCameraAttempt(width, height, frame = 0) {
  const center = qrCameraRegion(width, height)
  // A quick normal QR pass is followed by high-detail, off-center and inverted passes.
  const attempts = [
    { region: center, limit: 640, inversionAttempts: 'dontInvert' },
    { region: center, limit: 1000, inversionAttempts: 'dontInvert' },
    { region: { x: 0, y: 0, width, height }, limit: 1280, inversionAttempts: 'dontInvert' },
    { region: center, limit: 800, enhance: true, inversionAttempts: 'attemptBoth' },
  ]
  return attempts[frame % attempts.length]
}

export async function readQrCameraFrame(source, width, height, { detector, decoder, canvas, signal, frame = 0 } = {}) {
  if (!width || !height || signal?.aborted) return null
  const native = await detectNativeQr(source, detector, signal)
  if (native || signal?.aborted) return native
  // Give a working native scanner most frames; retain software fallback regularly.
  if (detector && frame % 3 !== 0) return null
  const { region, limit, enhance, inversionAttempts } = qrCameraAttempt(width, height, frame)
  const pixels = captureQrFrame(source, region, limit, canvas)
  const options = { enhance, inversionAttempts }
  if (signal?.aborted) return null
  return decoder ? decoder.decode(pixels, options, signal) : decodeQrPixels(pixels.data, pixels.width, pixels.height, options)
}

function captureQrFrame(source, region, limit, reusableCanvas) {
  const canvas = reusableCanvas || document.createElement('canvas')
  try {
    const scale = Math.min(2, limit / Math.max(region.width, region.height))
    const padding = 20
    const width = Math.max(1, Math.round(region.width * scale)) + padding * 2
    const height = Math.max(1, Math.round(region.height * scale)) + padding * 2
    if (canvas.width !== width) canvas.width = width
    if (canvas.height !== height) canvas.height = height
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Unable to prepare the QR image.')
    context.imageSmoothingEnabled = scale < 1
    context.imageSmoothingQuality = 'high'
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(source, region.x, region.y, region.width, region.height, padding, padding, canvas.width - padding * 2, canvas.height - padding * 2)
    return context.getImageData(0, 0, canvas.width, canvas.height)
  } finally { if (!reusableCanvas) { canvas.width = 0; canvas.height = 0 } }
}

export function readQrFrame(source, width, height, limit = 900, region = { x: 0, y: 0, width, height }, enhance = false) {
  const pixels = captureQrFrame(source, region, limit)
  return decodeQrPixels(pixels.data, pixels.width, pixels.height, { enhance })
}

export async function readQrPhoto(file, { signal } = {}) {
  let image
  let release = () => {}
  const decoder = createQrDecoder()
  const canvas = document.createElement('canvas')
  try {
    if (signal?.aborted) throw new DOMException('Reading cancelled.', 'AbortError')
    if (typeof createImageBitmap === 'function') {
      try { image = await createImageBitmap(file, { imageOrientation: 'from-image' }) }
      catch { /* Fall back to an image element on mobile browsers. */ }
    }
    if (!image) {
      const url = URL.createObjectURL(file)
      release = () => URL.revokeObjectURL(url)
      image = new Image()
      await new Promise((resolve, reject) => {
        image.onload = resolve
        image.onerror = () => reject(new Error('Unsupported QR photo.'))
        image.src = url
      })
    }
    const native = await detectNativeQr(image, createQrDetector(), signal)
    if (native) return native
    const width = image.naturalWidth || image.width
    const height = image.naturalHeight || image.height
    const regions = qrPhotoRegions(width, height)
    const attempts = [
      { region: regions[0], limit: 1600 },
      { region: regions[0], limit: 900 },
      ...regions.slice(1).map((region) => ({ region, limit: 1000 })),
      ...regions.map((region) => ({ region, limit: 900, enhance: true })),
    ]
    for (const { region, limit, enhance } of attempts) {
      if (signal?.aborted) throw new DOMException('Reading cancelled.', 'AbortError')
      const pixels = captureQrFrame(image, region, limit, canvas)
      const code = await decoder.decode(pixels, { enhance }, signal)
      if (code) return code
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    return null
  } finally { decoder.dispose(); canvas.width = 0; canvas.height = 0; image?.close?.(); release() }
}
