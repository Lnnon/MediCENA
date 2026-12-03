import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Check, IdCard, RotateCcw, Upload, X } from 'lucide-react'
import { supportsLiveCamera } from '../services/cameraCapture'
import { idCaptureBounds } from '../services/idCameraFrame'
import './IdCameraDialog.css'

export default function IdCameraDialog({ onClose, onCapture, title = 'Capture ID photo', initialOrientation = 'portrait' }) {
  const dialog = useRef(null)
  const video = useRef(null)
  const stage = useRef(null)
  const guide = useRef(null)
  const image = useRef(null)
  const picker = useRef(null)
  const captureJob = useRef(null)
  const titleId = useId()
  const [orientation, setOrientation] = useState(initialOrientation)
  const [device, setDevice] = useState('')
  const [devices, setDevices] = useState([])
  const [ready, setReady] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [photo, setPhoto] = useState(null)
  const [error, setError] = useState('')
  const liveAvailable = supportsLiveCamera()

  useEffect(() => {
    const element = dialog.current
    const previousFocus = document.activeElement
    element.showModal()
    return () => {
      if (captureJob.current) captureJob.current.cancelled = true
      element.close()
      if (previousFocus?.isConnected) previousFocus.focus({ preventScroll: true })
    }
  }, [])

  useEffect(() => {
    if (photo || !liveAvailable) return undefined
    let active = true
    let stream
    const element = video.current
    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: {
          ...(device ? { deviceId: { exact: device } } : { facingMode: { ideal: 'environment' } }),
          width: { ideal: 1920 }, height: { ideal: 1080 },
        } })
        if (!active) { stream.getTracks().forEach((track) => track.stop()); return }
        element.srcObject = stream
        await element.play()
        if (!active) return
        setReady(Boolean(element.videoWidth && element.videoHeight))
        const cameras = await navigator.mediaDevices.enumerateDevices().catch(() => [])
        if (active) setDevices(cameras.filter((camera) => camera.kind === 'videoinput'))
        stream.getVideoTracks().forEach((track) => { track.onended = () => {
          if (active) { setReady(false); setError('Camera disconnected. Choose another camera or use your device camera below.') }
        } })
      } catch (failure) {
        stream?.getTracks().forEach((track) => track.stop())
        if (active) {
          setReady(false)
          setError(failure.name === 'NotAllowedError'
            ? 'Camera permission was denied. Allow camera access in your browser, or use your device camera below.'
            : 'Camera preview is unavailable. Use your device camera below or upload a photo.')
        }
      }
    }
    void start()
    return () => {
      active = false
      stream?.getTracks().forEach((track) => track.stop())
      element.srcObject = null
    }
  }, [device, photo, liveAvailable])

  useEffect(() => {
    if (!photo) return undefined
    const element = image.current
    const url = URL.createObjectURL(photo)
    element.src = url
    return () => { element.removeAttribute('src'); URL.revokeObjectURL(url) }
  }, [photo])

  async function capture() {
    if (!ready || capturing) return
    const current = { cancelled: false }
    captureJob.current = current
    setCapturing(true)
    setError('')
    const canvas = document.createElement('canvas')
    try {
      const frame = video.current
      const previewBox = stage.current.getBoundingClientRect()
      const guideBox = guide.current.getBoundingClientRect()
      const bounds = idCaptureBounds({ videoWidth: frame.videoWidth, videoHeight: frame.videoHeight,
        previewWidth: previewBox.width, previewHeight: previewBox.height, guideWidth: guideBox.width, guideHeight: guideBox.height })
      canvas.width = Math.round(bounds.width)
      canvas.height = Math.round(bounds.height)
      if (canvas.width < 200 || canvas.height < 100) throw new Error('Move the ID closer or use a higher-resolution camera.')
      const context = canvas.getContext('2d')
      if (!context) throw new Error('Photo capture is unavailable. Use your device camera below.')
      context.drawImage(frame, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, canvas.width, canvas.height)
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', .95))
      if (current.cancelled) return
      if (!blob) throw new Error('The photo could not be captured. Please try again.')
      setPhoto(new File([blob], 'id-camera.jpg', { type: 'image/jpeg' }))
      setReady(false)
    } catch (failure) {
      if (!current.cancelled) setError(failure.message)
    } finally {
      canvas.width = 0; canvas.height = 0
      if (!current.cancelled) setCapturing(false)
      if (captureJob.current === current) captureJob.current = null
    }
  }

  function selectPhoto(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/jpeg', 'image/png'].includes(file.type) || !file.size || file.size > 8 * 1024 * 1024) {
      setError('Choose a JPG or PNG photo smaller than 8 MB.')
      return
    }
    setError(''); setReady(false); setPhoto(file)
  }

  return createPortal(<dialog ref={dialog} className="mc-modal id-camera-dialog" aria-labelledby={titleId}
    onCancel={(event) => { event.preventDefault(); event.stopPropagation(); onClose() }}>
    <header className="mc-modal-header"><div><h2 id={titleId}>{photo ? 'Review ID photo' : title}</h2><p>{photo ? 'Check that the name and ID number are clear.' : 'Fit the whole ID inside the guide.'}</p></div>
      <button type="button" className="mc-modal-close" aria-label="Close ID camera" onClick={onClose}><X size={19} /></button></header>
    <div className="id-camera-content">
      <div ref={stage} className={`id-camera-stage${photo ? ' is-review' : ''}`}>
        {photo ? <img ref={image} alt="Captured ID for review" /> : <>
          {liveAvailable && <video ref={video} autoPlay muted playsInline aria-label="ID camera preview" />}
          {!ready && <div className="id-camera-status" role="status"><Camera size={36} /><span>{error || !liveAvailable ? 'Use your device camera or choose a photo below.' : 'Opening camera…'}</span></div>}
          <div ref={guide} className={`id-camera-guide is-${orientation}`} aria-hidden="true"><span>Keep all ID edges inside</span></div>
        </>}
      </div>
      <aside className="id-camera-options">
        {!photo && <><strong><IdCard size={18} /> ID orientation</strong><div className="id-camera-orientation">
          {['portrait', 'landscape'].map((value) => <button type="button" key={value} className="mc-modal-button mc-modal-choice" aria-pressed={orientation === value} onClick={() => setOrientation(value)}>{value === 'portrait' ? 'Portrait' : 'Landscape'}</button>)}
        </div>{devices.length > 1 && <label>Camera<select value={device} onChange={(event) => { setReady(false); setError(''); setDevice(event.target.value) }}><option value="">Rear camera (automatic)</option>{devices.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}</select></label>}</>}
        <p>{photo ? 'Choose Retake if the photo is blurry, dark, or missing an edge.' : 'Move closer, hold steady, and avoid glare. The area inside the guide will be captured.'}</p>
        {(!liveAvailable || error) && <button type="button" className="mc-modal-button" onClick={() => picker.current.click()}><Upload size={17} />Use device camera</button>}
        {error && <p className="id-camera-error" role="alert">{error}</p>}
        <input hidden ref={picker} type="file" accept="image/jpeg,image/png" capture="environment" aria-label="Take an ID photo with the device camera" onChange={selectPhoto} />
      </aside>
    </div>
    <footer className="mc-modal-actions">{photo ? <>
      <button type="button" className="mc-modal-button" onClick={() => { setError(''); setReady(false); setPhoto(null) }}><RotateCcw size={18} />Retake</button>
      <button type="button" className="mc-modal-button mc-modal-primary" onClick={() => onCapture(photo)}><Check size={18} />Use photo</button>
    </> : <>
      <button type="button" className="mc-modal-button" onClick={onClose}>Cancel</button>
      <button type="button" className="mc-modal-button mc-modal-primary" disabled={!ready || capturing} onClick={capture}><Camera size={18} />{capturing ? 'Capturing…' : 'Capture photo'}</button>
    </>}</footer>
  </dialog>, document.body)
}
