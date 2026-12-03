import { createIdOcrWorker, parseGovernmentId, parseStaffId } from './idOcr.js'
import { createOcrWorkerManager } from './ocrWorkerManager.js'

const MAX_BYTES = 8 * 1024 * 1024
const MAX_PIXELS = 24_000_000
const cancelled = () => new DOMException('Reading cancelled.', 'AbortError')
const workers = createOcrWorkerManager(createIdOcrWorker)
export const warmIdOcrReader = () => workers.prepare()

export function validateIdPhotoFile(file) {
  if (!file || !['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPG or PNG photo.')
  if (!file.size || file.size > MAX_BYTES) throw new Error('Choose a JPG or PNG photo smaller than 8 MB.')
}

async function prepareIdImage(file, crop = null) {
  validateIdPhotoFile(file)
  let bitmap
  try {
    bitmap = await createImageBitmap(file)
    if (bitmap.width < 200 || bitmap.height < 100 || bitmap.width * bitmap.height > MAX_PIXELS) {
      throw new Error('Choose a clear ID photo at least 200 × 100 pixels and no larger than 24 megapixels.')
    }
    const bounds = crop ? {
      x: bitmap.width * Math.max(0, Math.min(90, crop.left)) / 100,
      y: bitmap.height * Math.max(0, Math.min(90, crop.top)) / 100,
      width: bitmap.width * Math.max(10, Math.min(crop.width, 100 - crop.left)) / 100,
      height: bitmap.height * Math.max(10, Math.min(crop.height, 100 - crop.top)) / 100,
    } : { x: 0, y: 0, width: bitmap.width, height: bitmap.height }
    const scale = Math.min(2, 1600 / Math.max(bounds.width, bounds.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bounds.width * scale))
    canvas.height = Math.max(1, Math.round(bounds.height * scale))
    const context = canvas.getContext('2d', { willReadFrequently: true })
    if (!context) throw new Error('Image processing is unavailable in this browser. Try another browser or enter the details manually.')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(bitmap, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height)
    return canvas
  } catch (error) {
    if (error.name === 'InvalidStateError' || error.name === 'EncodingError') throw new Error('This photo could not be opened. Choose another JPG or PNG.', { cause: error })
    throw error
  } finally { bitmap?.close() }
}

function philHealthDetailsBounds(original) {
  // The green card puts the printed details between the portrait and the right edge.
  // Locate the card against the surrounding photo before enlarging that region.
  const sample = document.createElement('canvas')
  const scale = Math.min(1, 240 / Math.max(original.width, original.height))
  sample.width = Math.round(original.width * scale)
  sample.height = Math.round(original.height * scale)
  const context = sample.getContext('2d', { willReadFrequently: true })
  context.drawImage(original, 0, 0, sample.width, sample.height)
  const { data } = context.getImageData(0, 0, sample.width, sample.height)
  const rows = Array(sample.height).fill(0)
  const columns = Array(sample.width).fill(0)
  for (let y = 0; y < sample.height; y++) {
    for (let x = 0; x < sample.width; x++) {
      const offset = (y * sample.width + x) * 4
      const red = data[offset], green = data[offset + 1], blue = data[offset + 2]
      if (green >= 80 && green - red >= 6 && red - blue >= 10 && green - blue >= 25) {
        rows[y]++
        columns[x]++
      }
    }
  }
  if (rows.reduce((sum, count) => sum + count, 0) < sample.width * sample.height * .09) return null
  const rowThreshold = Math.max(...rows) * .22
  const columnThreshold = Math.max(...columns) * .22
  const left = columns.findIndex((count) => count >= columnThreshold)
  const top = rows.findIndex((count) => count >= rowThreshold)
  const width = columns.findLastIndex((count) => count >= columnThreshold) - left + 1
  const height = rows.findLastIndex((count) => count >= rowThreshold) - top + 1
  if (width / height < 1.25 || width / height > 2.15) return null
  const xScale = original.width / sample.width
  const yScale = original.height / sample.height
  return {
    x: (left + width * .35) * xScale,
    y: (top + height * .25) * yScale,
    width: width * .55 * xScale,
    height: height * .27 * yScale,
  }
}

export function staffIdDetailsBounds({ width, height }) {
  if (width / height < .45 || width / height > .9) return null
  // Portrait staff cards put small name/number/office text below the photo.
  // Keep that whole band; reading the portrait, signature and QR together
  // otherwise causes text segmentation to miss the actual employee details.
  return { x: width * .03, y: height * .56, width: width * .94, height: height * .33 }
}

export function staffNameBounds({ data, width, height }) {
  const rows = []
  for (let y = Math.floor(height * .55); y < height * .79; y++) {
    let count = 0
    for (let x = Math.floor(width * .04); x < width * .96; x++) {
      const i = (y * width + x) * 4
      if (data[i + 2] - data[i] > 18 && data[i + 2] - data[i + 1] > 4 && data[i] + data[i + 1] + data[i + 2] < 660) count++
    }
    rows.push({ y, count })
  }
  const peak = Math.max(0, ...rows.map((row) => row.count))
  if (peak < width * .1) return null
  const groups = []
  for (const row of rows.filter(({ count }) => count >= Math.max(width * .08, peak * .3))) {
    const previous = groups.at(-1)
    if (previous && row.y - previous.bottom <= 3) { previous.bottom = row.y; previous.score += row.count }
    else groups.push({ top: row.y, bottom: row.y, score: row.count })
  }
  const group = groups.filter((item) => item.bottom - item.top >= 2 && item.bottom - item.top < height * .065).sort((a, b) => b.score - a.score)[0]
  if (!group) return null
  const padding = Math.max(3, Math.round(height * .008))
  let left = width, right = 0
  for (let y = group.top; y <= group.bottom; y++) {
    for (let x = Math.floor(width * .04); x < width * .96; x++) {
      const i = (y * width + x) * 4
      if (data[i + 2] - data[i] > 18 && data[i + 2] - data[i + 1] > 4 && data[i] + data[i + 1] + data[i + 2] < 660) {
        left = Math.min(left, x); right = Math.max(right, x)
      }
    }
  }
  const x = Math.max(0, left - padding)
  return { x, y: Math.max(0, group.top - padding), width: Math.min(width - x, right - left + padding * 2 + 1), height: group.bottom - group.top + padding * 2 + 1 }
}

function staffTextRegions(original) {
  if (!staffIdDetailsBounds(original)) return null
  const sample = document.createElement('canvas')
  const scale = Math.min(1, 360 / original.width)
  sample.width = Math.round(original.width * scale)
  sample.height = Math.round(original.height * scale)
  const context = sample.getContext('2d', { willReadFrequently: true })
  context.drawImage(original, 0, 0, sample.width, sample.height)
  const detected = staffNameBounds(context.getImageData(0, 0, sample.width, sample.height))
  sample.width = 0; sample.height = 0
  if (!detected) return null
  const name = Object.fromEntries(Object.entries(detected).map(([key, value]) => [key, value / scale]))
  const bodyTop = name.y + name.height
  return { name, body: { x: original.width * .34, y: bodyTop, width: original.width * .63, height: Math.max(original.height * .1, original.height * .87 - bodyTop) } }
}

function colorDetailsImage(original, bounds) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(3, Math.max(1, 1400 / bounds.width))
  canvas.width = Math.round(bounds.width * scale)
  canvas.height = Math.round(bounds.height * scale)
  const context = canvas.getContext('2d')
  context.imageSmoothingQuality = 'high'
  // A white frame around a dark card can make the OCR threshold discard its
  // faint text. Read the original colored text region without adding a frame.
  context.drawImage(original, bounds.x, bounds.y, bounds.width, bounds.height,
    0, 0, canvas.width, canvas.height)
  return canvas
}

function contrastImage(original, bounds) {
  const canvas = document.createElement('canvas')
  const region = bounds || { x: 0, y: 0, width: original.width, height: original.height }
  const scale = bounds ? Math.min(3, Math.max(1, 900 / region.width)) : 1
  canvas.width = Math.max(1, Math.round(region.width * scale))
  canvas.height = Math.max(1, Math.round(region.height * scale))
  const context = canvas.getContext('2d', { willReadFrequently: true })
  context.imageSmoothingQuality = 'high'
  context.drawImage(original, region.x, region.y, region.width, region.height, 0, 0, canvas.width, canvas.height)
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  const histogram = new Uint32Array(256)
  for (let i = 0; i < image.data.length; i += 4) histogram[Math.round(image.data[i] * .299 + image.data[i + 1] * .587 + image.data[i + 2] * .114)]++
  const tail = canvas.width * canvas.height * .01
  let low = 0, high = 255, sum = 0
  while (low < 255 && (sum += histogram[low]) < tail) low++
  sum = 0
  while (high > low && (sum += histogram[high]) < tail) high--
  const range = Math.max(40, high - low)
  for (let i = 0; i < image.data.length; i += 4) {
    const gray = image.data[i] * .299 + image.data[i + 1] * .587 + image.data[i + 2] * .114
    const value = Math.max(0, Math.min(255, (gray - low) * 255 / range))
    image.data[i] = value; image.data[i + 1] = value; image.data[i + 2] = value
  }
  context.putImageData(image, 0, 0)
  return canvas
}

export function rankIdReading(fields, confidence = 0, kind = 'patient') {
  const names = kind === 'staff' ? ['first_name', 'last_name'] : ['firstName', 'lastName']
  const relevant = kind === 'staff' ? ['middle_initial', 'staff_id_number', 'office', 'position'] : ['middleName', 'birthDate', 'sex', 'contactNumber', 'philHealthId']
  return names.reduce((sum, key) => sum + (fields[key] ? 8 : 0), 0)
    + relevant.reduce((sum, key) => sum + (fields[key] ? 2 : 0), 0) + Math.max(0, Number(confidence) || 0) / 100
}

export function selectIdReading(readings, kind = 'patient') {
  if (!readings.length) return null
  const candidates = [...readings].sort((a, b) => rankIdReading(b.fields, b.confidence, kind) - rankIdReading(a.fields, a.confidence, kind))
  const best = { ...candidates[0], fields: { ...candidates[0].fields } }
  const nameKeys = kind === 'staff' ? ['first_name', 'middle_initial', 'last_name'] : ['firstName', 'middleName', 'lastName']
  const normalize = (value) => String(value || '').trim().toUpperCase().replace(/\s+/g, ' ')
  for (const candidate of candidates.slice(1)) {
    const compatible = nameKeys.every((key) => !candidate.fields[key] || !best.fields[key] || normalize(candidate.fields[key]) === normalize(best.fields[key]))
    if (!compatible) continue
    for (const [key, value] of Object.entries(candidate.fields)) {
      if (best.fields[key] || !value || key === 'nameNeedsReview') continue
      best.fields[key] = value
      if (nameKeys.includes(key) && candidate.fields.nameNeedsReview) best.fields.nameNeedsReview = true
    }
  }
  const conflicting = (key) => candidates.some((candidate) => candidate.fields[key] && best.fields[key] && normalize(candidate.fields[key]) !== normalize(best.fields[key]))
  if (nameKeys.some(conflicting)) best.fields.nameNeedsReview = true
  const detailKeys = kind === 'staff' ? ['staff_id_number', 'office', 'position'] : ['birthDate', 'sex', 'contactNumber', 'philHealthId']
  return { ...best, passes: readings.length, detailConflict: detailKeys.some(conflicting) }
}

export async function recognizeIdImage(file, { kind = 'patient', type = 'other', crop, signal, onProgress = () => {}, onPartial = () => {}, onValidated = () => {}, timeoutMs = 60000 } = {}) {
  let worker, lease, original, closed = false, finished = false, timer, abortHandler
  const candidates = []
  const check = () => { if (closed || signal?.aborted) throw cancelled() }
  const parse = (text) => kind === 'staff' ? parseStaffId(text) : parseGovernmentId(text, type)
  const run = async () => {
    check()
    onProgress({ progress: 0, message: 'Preparing photo' })
    original = await prepareIdImage(file, crop).then((canvas) => {
      if (closed || signal?.aborted) { canvas.width = 0; canvas.height = 0; throw cancelled() }
      return canvas
    })
    check()
    onValidated()
    onProgress({ progress: 5, message: 'Loading ID reader' })
    const isPhilHealth = kind === 'patient' && type === 'philhealth'
    const detailsBounds = !crop ? (isPhilHealth ? philHealthDetailsBounds(original) : kind === 'staff' ? staffIdDetailsBounds(original) : null) : null
    const staffRegions = kind === 'staff' && !crop ? staffTextRegions(original) : null
    const passes = staffRegions ? [
      { mode: '7', bounds: staffRegions.name, segment: 'name' },
      { mode: '6', bounds: staffRegions.body, segment: 'body' },
      { mode: '11', bounds: detailsBounds },
      { mode: '6', bounds: detailsBounds, enhanced: true },
    ] : [
      { mode: detailsBounds ? '6' : '11', bounds: detailsBounds },
      { mode: detailsBounds ? '11' : '6', bounds: detailsBounds },
      { mode: '6', bounds: detailsBounds, enhanced: true },
      ...(detailsBounds ? [{ mode: '11' }] : []),
    ]
    const required = kind === 'staff' ? ['first_name', 'last_name', 'staff_id_number'] : ['firstName', 'lastName', 'birthDate']
    if (isPhilHealth) required.push('sex')
    const labeledFields = kind === 'staff' ? [[/middle\s*(?:name|initial)/i, 'middle_initial']]
      : [[/middle\s*name|gitnang/i, 'middleName'], [/\bsex\b|kasarian/i, 'sex'], [/\bcontact|\bmobile/i, 'contactNumber']]
    let pass = -1
    const acquired = await workers.acquire((message) => {
      if (closed || signal?.aborted) return
      const fraction = Math.max(0, Math.min(1, message.progress || 0))
      if (message.status === 'recognizing text' && pass >= 0) onProgress({ progress: Math.round(20 + (pass + fraction) * 75 / passes.length), message: pass ? 'Checking another reading' : 'Reading printed details' })
      else if (pass < 0) onProgress({ progress: Math.round(5 + fraction * 14), message: 'Loading ID reader' })
    }, signal)
    if (closed || signal?.aborted) { await acquired.release(true); throw cancelled() }
    lease = acquired
    worker = lease.worker
    check()
    const segments = {}
    const readingStarted = performance.now()
    for (const [index, settings] of passes.entries()) {
      check(); pass = index
      const source = settings.enhanced ? contrastImage(original, settings.bounds) : settings.bounds ? colorDetailsImage(original, settings.bounds) : original
      let data
      try {
        await worker.setParameters({ tessedit_pageseg_mode: settings.mode, preserve_interword_spaces: '1', user_defined_dpi: '300', tessedit_do_invert: '1' })
        ;({ data } = await worker.recognize(source, { rotateAuto: !settings.bounds && index === 0 }))
      } finally { if (source !== original) { source.width = 0; source.height = 0 } }
      check()
      if (settings.segment) segments[settings.segment] = data
      const text = settings.segment === 'body' ? `${segments.name?.text || ''}\n${data.text || ''}` : data.text || ''
      const confidence = settings.segment === 'body' ? Math.min(segments.name?.confidence || 0, data.confidence || 0) : data.confidence || 0
      const fields = parse(text)
      candidates.push({ fields, text, confidence })
      const best = selectIdReading(candidates, kind)
      if (Object.entries(best.fields).some(([key, value]) => key !== 'nameNeedsReview' && value)) onPartial(best)
      const missingPrintedField = labeledFields.some(([label, key]) => label.test(text) && !best.fields[key])
      if (required.every((key) => best.fields[key]) && !missingPrintedField && best.confidence >= (kind === 'staff' ? 70 : 80) &&
        (kind === 'staff' || !best.fields.nameNeedsReview) && (!isPhilHealth || best.fields.philHealthId || !settings.bounds)) break
      if (performance.now() - readingStarted > 12000 && Object.values(best.fields).some((value) => typeof value === 'string' && value)) break
    }
    finished = true
    onProgress({ progress: 100, message: 'Ready for review' })
    return selectIdReading(candidates, kind)
  }
  const interruption = new Promise((resolve, reject) => {
    timer = window.setTimeout(() => {
      const best = selectIdReading(candidates, kind)
      if (best && Object.values(best.fields).some((value) => typeof value === 'string' && value)) resolve({ ...best, partial: true })
      else reject(new Error('No readable details were found within the time limit. Take a closer photo of the printed text or enter the details manually.'))
    }, timeoutMs)
    abortHandler = () => reject(cancelled())
    signal?.addEventListener('abort', abortHandler, { once: true })
    if (signal?.aborted) abortHandler()
  })
  try { return await Promise.race([run(), interruption]) } catch (error) {
    if (typeof error === 'string') throw new Error('The ID reader could not load or finish. Refresh the page and try again, or enter the details manually.', { cause: error })
    throw error
  } finally {
    closed = true
    window.clearTimeout(timer)
    signal?.removeEventListener('abort', abortHandler)
    await lease?.release(!finished)
    if (original) { original.width = 0; original.height = 0 }
  }
}

export async function rotateIdPhoto(file, direction = 1) {
  const original = await prepareIdImage(file)
  const canvas = document.createElement('canvas')
  try {
    canvas.width = original.height; canvas.height = original.width
    const context = canvas.getContext('2d')
    context.translate(canvas.width / 2, canvas.height / 2)
    context.rotate((direction < 0 ? -1 : 1) * Math.PI / 2)
    context.drawImage(original, -original.width / 2, -original.height / 2)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .95))
    if (!blob) throw new Error('This photo could not be rotated. Choose another photo.')
    return new File([blob], 'rotated-id.jpg', { type: 'image/jpeg' })
  } finally { original.width = 0; original.height = 0; canvas.width = 0; canvas.height = 0 }
}
