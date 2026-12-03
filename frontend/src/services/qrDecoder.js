import { decodeQrPixels } from './qrPixels.js'

// One worker and one in-flight image per scanner; old frames never form a queue.
export function createQrDecoder({ createWorker = () => new Worker(new URL('./qrDecoder.worker.js', import.meta.url), { type: 'module' }) } = {}) {
  let worker
  let pending
  let sequence = 0
  let disposed = false

  const finish = (code) => {
    const current = pending
    pending = null
    current?.cleanup()
    current?.resolve(code)
  }
  const disableWorker = () => {
    worker?.terminate()
    worker = null
    finish(null)
  }
  try {
    worker = createWorker()
    worker.onmessage = ({ data }) => {
      if (data.id !== pending?.id) return
      if (data.error) disableWorker()
      else finish(data.code || null)
    }
    worker.onerror = disableWorker
    worker.onmessageerror = disableWorker
  } catch {
    worker = null
  }

  return {
    async decode({ data, width, height }, options = {}, signal) {
      if (disposed || signal?.aborted || pending) return null
      if (!worker) return decodeQrPixels(data, width, height, options)
      return new Promise((resolve) => {
        const id = ++sequence
        const abort = () => disableWorker()
        const timeout = setTimeout(disableWorker, 4000)
        pending = { id, resolve, cleanup: () => {
          clearTimeout(timeout)
          signal?.removeEventListener('abort', abort)
        } }
        signal?.addEventListener('abort', abort, { once: true })
        try {
          worker.postMessage({ id, pixels: data, width, height, options }, [data.buffer])
        } catch {
          disableWorker()
        }
      })
    },
    dispose() {
      disposed = true
      disableWorker()
    },
  }
}
