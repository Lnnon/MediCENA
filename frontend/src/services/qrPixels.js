import jsQR from 'jsqr'

export function decodeQrPixels(data, width, height, { enhance = false, inversionAttempts = 'attemptBoth' } = {}) {
  if (enhance) enhanceContrast(data)
  return jsQR(data, width, height, { inversionAttempts })?.data || null
}

function enhanceContrast(data) {
  const histogram = new Uint32Array(256)
  for (let i = 0; i < data.length; i += 4) histogram[Math.round(data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114)]++
  const tail = data.length / 4 * .02
  let low = 0, high = 255, sum = 0
  while (low < 254 && (sum += histogram[low]) < tail) low++
  sum = 0
  while (high > low && (sum += histogram[high]) < tail) high--
  const range = Math.max(30, high - low)
  for (let i = 0; i < data.length; i += 4) {
    const value = Math.max(0, Math.min(255, (data[i] * .299 + data[i + 1] * .587 + data[i + 2] * .114 - low) * 255 / range))
    data[i] = value; data[i + 1] = value; data[i + 2] = value
  }
}
