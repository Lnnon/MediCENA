// A normal script tag keeps this local library outside Vite's module graph.
// Optimized dependency URLs can expire while a registration form is open.
export function createLocalOcrLoader(environment = globalThis, baseUrl = import.meta.env?.BASE_URL || '/') {
  let pending
  let retry = 0
  const base = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`
  return function load() {
    if (!pending) {
      pending = new Promise((resolve, reject) => {
        if (typeof environment.Tesseract?.createWorker === 'function') {
          resolve(environment.Tesseract)
          return
        }
        const document = environment.document
        if (!document?.head) { reject(new Error('The ID reader requires a browser.')); return }
        const script = document.createElement('script')
        let timer
        const finish = (error) => {
          environment.clearTimeout(timer)
          script.onload = null
          script.onerror = null
          if (error) { script.remove(); reject(error) }
          else resolve(environment.Tesseract)
        }
        script.src = `${base}ocr/tesseract.min.js${retry ? `?retry=${retry}` : ''}`
        script.async = true
        script.onload = () => finish(typeof environment.Tesseract?.createWorker === 'function'
          ? null : new Error('The ID reader did not load correctly.'))
        script.onerror = () => finish(new Error('The ID reader could not be downloaded.'))
        timer = environment.setTimeout(() => finish(new Error('The ID reader download timed out.')), 20000)
        document.head.append(script)
      }).catch((error) => {
        pending = undefined
        retry += 1
        throw error
      })
    }
    return pending
  }
}

export const loadLocalOcrEngine = createLocalOcrLoader()
