import { decodeQrPixels } from './qrPixels.js'

globalThis.onmessage = ({ data: { id, pixels, width, height, options } }) => {
  try {
    const code = decodeQrPixels(pixels, width, height, options)
    globalThis.postMessage({ id, code })
  } catch {
    globalThis.postMessage({ id, code: null, error: true })
  }
}
