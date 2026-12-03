import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Flashlight, ScanLine, Upload, X } from 'lucide-react'
import { supportsLiveCamera } from '../../../services/cameraCapture'
import { createQrDetector, readQrCameraFrame, readQrPhoto } from '../../../services/qrReader'
import { prepareQrCamera } from '../../../services/qrCamera'
import { createQrDecoder } from '../../../services/qrDecoder'
import './ReferralQrScanner.css'

function ScannerDialog({ onScan, onClose, title, description }) {
  const dialog = useRef(null)
  const video = useRef(null)
  const picker = useRef(null)
  const nativeCamera = useRef(null)
  const lookupController = useRef(null)
  const cameraTrack = useRef(null)
  const scanInProgress = useRef(false)
  const titleId = useId()
  const [camera, setCamera] = useState(false)
  const [cameraReady, setCameraReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [detectedCode, setDetectedCode] = useState('')
  const [message, setMessage] = useState('')
  const [useDeviceCamera, setUseDeviceCamera] = useState(false)
  const [cameraControls, setCameraControls] = useState(null)
  const [zoom, setZoom] = useState(1)
  const [torch, setTorch] = useState(false)
  const liveCameraAvailable = supportsLiveCamera() && !useDeviceCamera

  useEffect(() => {
    const element = dialog.current
    element.showModal()
    return () => {
      lookupController.current?.abort()
      element.close()
    }
  }, [])

  async function lookup(code, signal) {
    setDetectedCode(code.trim().toUpperCase())
    const error = await onScan(code.trim().toUpperCase(), signal)
    if (signal.aborted) return
    if (error) setMessage(error)
    else onClose()
  }

  async function scanImage(file) {
    if (scanInProgress.current || !file) return
    setCamera(false)
    setMessage('')
    setDetectedCode('')
    if (!(file.type.startsWith('image/') || (!file.type && /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name))) || file.size > 15 * 1024 * 1024) {
      setMessage('Choose an image smaller than 15 MB.')
      return
    }
    const controller = new AbortController()
    lookupController.current?.abort()
    lookupController.current = controller
    scanInProgress.current = true
    setBusy(true)
    try {
      const code = await readQrPhoto(file, { signal: controller.signal })
      if (controller.signal.aborted) return
      if (code) {
        try { await lookup(code, controller.signal) }
        catch { if (!controller.signal.aborted) setMessage('The QR was read, but its record could not be loaded. Check your connection and try again.') }
      } else setMessage('No QR code found. Keep the whole code visible and move closer, or upload a clearer photo.')
    } catch {
      if (!controller.signal.aborted) setMessage('Unable to read this image. Try another photo.')
    } finally {
      scanInProgress.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  const scanCameraCode = useEffectEvent(async (code) => {
    if (scanInProgress.current) return
    scanInProgress.current = true
    setCamera(false)
    setBusy(true)
    setDetectedCode(code.trim().toUpperCase())
    const controller = new AbortController()
    lookupController.current = controller
    try {
      await lookup(code, controller.signal)
    } catch {
      if (!controller.signal.aborted) setMessage('Unable to look up this code. Try again.')
    } finally {
      scanInProgress.current = false
      if (!controller.signal.aborted) setBusy(false)
    }
  })

  useEffect(() => {
    if (!camera) return undefined
    let active = true
    let stream
    let timer
    let frame = 0
    const controller = new AbortController()
    const detector = createQrDetector()
    const decoder = createQrDecoder()
    const frameCanvas = document.createElement('canvas')
    const stop = () => {
      window.clearTimeout(timer)
      controller.abort()
      decoder.dispose()
      frameCanvas.width = 0
      frameCanvas.height = 0
      stream?.getTracks().forEach((track) => track.stop())
      if (cameraTrack.current === stream?.getVideoTracks()[0]) cameraTrack.current = null
    }
    const showCameraError = () => {
      setCamera(false)
      setUseDeviceCamera(true)
      setMessage('Camera preview is unavailable. Select Take QR Photo to use your device camera, or upload an image.')
    }

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false,
        })
        if (!active) {
          stop()
          return
        }
        const element = video.current
        if (!element) { stop(); return }
        element.srcObject = stream
        await element.play()
        if (!active) return
        cameraTrack.current = stream.getVideoTracks()[0]
        const controls = await prepareQrCamera(cameraTrack.current)
        if (!active) return
        setCameraControls(controls)
        setZoom(controls.currentZoom)
        setTorch(false)
        setCameraReady(true)
        stream.getVideoTracks().forEach((track) => {
          track.addEventListener('ended', () => { if (active) showCameraError() }, { once: true })
        })
        const scan = async () => {
          if (!active || controller.signal.aborted) return
          if (!element.videoWidth || element.readyState < 2) { timer = window.setTimeout(scan, 200); return }
          try {
            const startedAt = performance.now()
            const code = await readQrCameraFrame(element, element.videoWidth, element.videoHeight, { detector, decoder, canvas: frameCanvas, signal: controller.signal, frame: frame++ })
            if (!active || controller.signal.aborted) return
            if (code) {
              stop()
              void scanCameraCode(code)
              return
            }
            timer = window.setTimeout(scan, Math.max(0, 120 - (performance.now() - startedAt)))
          } catch {
            stop()
            if (active) showCameraError()
          }
        }
        void scan()
      } catch {
        stop()
        if (active) showCameraError()
      }
    }

    void start()
    return () => { active = false; stop() }
  }, [camera])

  return createPortal(
    <dialog ref={dialog} className="mc-modal referral-qr-dialog" aria-labelledby={titleId}
      onCancel={(event) => { event.preventDefault(); onClose() }}>
      <header className="mc-modal-header">
        <h2 id={titleId}>{title}</h2>
        <button className="mc-modal-close" type="button" aria-label="Close QR scanner" onClick={onClose}><X size={19} /></button>
      </header>
      <div className="mc-modal-body referral-qr-body">
        <p>{description}</p>
        {camera && <div className="referral-qr-preview"><video ref={video} autoPlay muted playsInline aria-label="QR camera preview" /><span className="referral-qr-guide" aria-hidden="true" /></div>}
        {camera && !cameraReady && <p role="status">Starting camera…</p>}
        {camera && cameraReady && <p className="referral-qr-hint">Center the whole QR code inside the guide. Hold steady and move back slightly if the image is blurry.</p>}
        {camera && cameraReady && (cameraControls?.zoom || cameraControls?.torch) && <div className="referral-qr-camera-controls">
          {cameraControls.zoom && <label>Camera zoom · {Number(zoom).toFixed(1)}×<input type="range" aria-label="Camera zoom" min={cameraControls.zoom.min} max={cameraControls.zoom.max} step={cameraControls.zoom.step || .1} value={zoom} onChange={(event) => {
            const value = Number(event.target.value)
            setZoom(value)
            cameraTrack.current?.applyConstraints({ advanced: [{ zoom: value }] }).catch(() => setMessage('This camera could not change zoom. Move the phone closer instead.'))
          }} /></label>}
          {cameraControls.torch && <button className="mc-modal-button" type="button" aria-pressed={torch} onClick={async () => {
            try { await cameraTrack.current?.applyConstraints({ advanced: [{ torch: !torch }] }); setTorch(!torch) }
            catch { setMessage('Unable to switch the camera light.') }
          }}><Flashlight size={16} />{torch ? 'Light Off' : 'Light On'}</button>}
        </div>}
        {busy && <p role="status">{detectedCode ? `QR detected: ${detectedCode}. Loading its record…` : 'Reading the QR photo…'}</p>}
        {message && <p className="referral-qr-message" role="alert">{message}</p>}
        <div className="referral-qr-actions">
          <button className="mc-modal-button mc-modal-secondary" type="button" disabled={busy} onClick={() => {
            setMessage('')
            setDetectedCode('')
            if (camera) setCamera(false)
            else if (liveCameraAvailable) { setCameraReady(false); setCamera(true) }
            else nativeCamera.current?.click()
          }}><Camera size={16} />{camera ? 'Stop Camera' : liveCameraAvailable ? 'Start Camera' : 'Take QR Photo'}</button>
          <button className="mc-modal-button mc-modal-secondary" type="button" disabled={busy} onClick={() => picker.current.click()}><Upload size={16} />Upload QR Photo</button>
          <input ref={picker} hidden type="file" accept="image/*" aria-label="Choose a QR photo" onChange={(event) => {
            void scanImage(event.target.files[0])
            event.target.value = ''
          }} />
          <input ref={nativeCamera} hidden type="file" accept="image/*" capture="environment" aria-label="Take a QR photo with the device camera" onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) void scanImage(file)
          }} />
        </div>
      </div>
    </dialog>,
    document.body,
  )
}

export default function ReferralQrScanner({
  onScan, title = 'Scan Referral QR', description = 'Scan the code on the referral stub or upload a photo of it.',
}) {
  const [open, setOpen] = useState(false)
  return <>
    <button className="bhc-toolbar-toggle" type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      <ScanLine size={16} aria-hidden="true" />Scan QR
    </button>
    {open && <ScannerDialog onScan={onScan} title={title} description={description} onClose={() => setOpen(false)} />}
  </>
}
