import { useEffect, useRef, useState } from 'react'
import { Camera, Check, RotateCcw, Upload, UserRound } from 'lucide-react'
import { supportsLiveCamera } from '../services/cameraCapture'
import './FacePhotoCapture.css'

function canvasPhoto(canvas) {
  return new Promise((resolve, reject) => canvas.toBlob((blob) => {
    if (blob) resolve(new File([blob], 'staff-face.jpg', { type: 'image/jpeg' }))
    else reject(new Error('Unable to prepare the photo. Please try again.'))
  }, 'image/jpeg', 0.9))
}

async function prepareUpload(file) {
  if (!['image/jpeg', 'image/png'].includes(file.type)) throw new Error('Choose a JPG or PNG face photo.')
  if (file.size > 8 * 1024 * 1024) throw new Error('Choose a face photo smaller than 8 MB.')
  const url = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    if (image.naturalWidth < 200 || image.naturalHeight < 200 || image.naturalWidth * image.naturalHeight > 24_000_000) {
      throw new Error('Choose a clear photo at least 200 × 200 pixels and no larger than 24 megapixels.')
    }
    const scale = Math.min(1, 1024 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.round(image.naturalWidth * scale)
    canvas.height = Math.round(image.naturalHeight * scale)
    if (Math.min(canvas.width, canvas.height) < 200) throw new Error('Choose a photo with your face filling the frame, at least 200 × 200 pixels.')
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await canvasPhoto(canvas)
  } finally {
    URL.revokeObjectURL(url)
  }
}

export default function FacePhotoCapture({ photo, onPhoto, onBusyChange, disabled = false }) {
  const input = useRef(null)
  const nativeCamera = useRef(null)
  const video = useRef(null)
  const photoPreview = useRef(null)
  const stream = useRef(null)
  const generation = useRef(0)
  const [starting, setStarting] = useState(false)
  const [cameraOpen, setCameraOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [error, setError] = useState('')
  const [useDeviceCamera, setUseDeviceCamera] = useState(false)
  const busy = starting || processing
  const liveCameraAvailable = supportsLiveCamera() && !useDeviceCamera

  useEffect(() => {
    if (!photo || cameraOpen || !photoPreview.current) return undefined
    const url = URL.createObjectURL(photo)
    photoPreview.current.src = url
    return () => URL.revokeObjectURL(url)
  }, [photo, cameraOpen])

  useEffect(() => {
    onBusyChange(busy)
  }, [busy, onBusyChange])

  useEffect(() => () => {
    generation.current += 1
    stream.current?.getTracks().forEach((track) => track.stop())
    onBusyChange(false)
  }, [onBusyChange])

  useEffect(() => {
    if (!cameraOpen || !video.current) return
    video.current.srcObject = stream.current
  }, [cameraOpen])

  function stopCamera() {
    generation.current += 1
    stream.current?.getTracks().forEach((track) => track.stop())
    stream.current = null
    setCameraOpen(false)
    setStarting(false)
    setReady(false)
  }

  async function startCamera() {
    setError('')
    stopCamera()
    if (!liveCameraAvailable) {
      nativeCamera.current?.click()
      return
    }
    const request = ++generation.current
    setStarting(true)
    try {
      const media = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'user' }, width: { ideal: 1280 }, height: { ideal: 960 } }, audio: false,
      })
      if (request !== generation.current) {
        media.getTracks().forEach((track) => track.stop())
        return
      }
      stream.current = media
      setCameraOpen(true)
    } catch (cameraError) {
      if (request !== generation.current) return
      setUseDeviceCamera(true)
      setError(cameraError.name === 'NotAllowedError'
        ? 'Camera preview permission was denied. Select Take Face Photo to use your device camera, or upload a photo.'
        : 'Camera preview is unavailable. Select Take Face Photo to use your device camera, or upload a photo.')
    } finally {
      if (request === generation.current) setStarting(false)
    }
  }

  async function capture() {
    const source = video.current
    if (!source?.videoWidth || !source.videoHeight) return
    const request = generation.current
    setProcessing(true)
    setError('')
    try {
      const width = Math.min(source.videoWidth, source.videoHeight * 3 / 4)
      const height = width * 4 / 3
      const canvas = document.createElement('canvas')
      canvas.width = Math.min(768, Math.round(width))
      canvas.height = Math.round(canvas.width * 4 / 3)
      if (canvas.width < 200) throw new Error('The camera resolution is too low. Upload a clear face photo instead.')
      canvas.getContext('2d').drawImage(source, (source.videoWidth - width) / 2, (source.videoHeight - height) / 2,
        width, height, 0, 0, canvas.width, canvas.height)
      const file = await canvasPhoto(canvas)
      if (request !== generation.current) return
      stopCamera()
      onPhoto(file)
    } catch (captureError) {
      if (request === generation.current) setError(captureError.message)
    } finally {
      setProcessing(false)
    }
  }

  async function upload(event) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    stopCamera()
    const request = generation.current
    setProcessing(true)
    setError('')
    try {
      const prepared = await prepareUpload(file)
      if (request === generation.current) onPhoto(prepared)
    } catch (uploadError) {
      if (request === generation.current) setError(uploadError.message || 'Unable to read this photo. Choose another JPG or PNG.')
    } finally {
      setProcessing(false)
    }
  }

  return (
    <div className="face-photo-capture">
      <div className="face-photo-view">
        <div className="face-photo-frame">
          {cameraOpen ? <>
            <video ref={video} autoPlay muted playsInline aria-label="Front camera preview"
              onLoadedData={() => setReady(true)} onError={() => { stopCamera(); setUseDeviceCamera(true); setError('Camera preview is unavailable. Select Take Face Photo to use your device camera, or upload a photo.') }} />
            <span className="face-photo-guide" aria-hidden="true" />
          </> : photo ? <img ref={photoPreview} alt="Your face photo for the staff application" /> : (
            <div className="face-photo-placeholder"><UserRound size={64} /><span>Your face photo will appear here</span></div>
          )}
        </div>
        {cameraOpen && <button type="button" className="registration-primary" disabled={!ready || busy} onClick={capture}>
          <Camera size={19} />{processing ? 'Preparing photo…' : 'Capture Face Photo'}
        </button>}
        {photo && !cameraOpen && <p className="face-photo-saved" role="status"><Check size={18} /> Photo ready to submit</p>}
      </div>
      <div className="face-photo-instructions">
        <h3>{photo ? 'Review your face photo' : 'Take a clear face photo'}</h3>
        <p>Face the camera, keep your whole face inside the guide, and use good lighting. Remove anything covering your face.</p>
        <p>Your photo will be saved with your application for CHO review and kept on your staff account after approval.</p>
        <div className="face-photo-actions">
          <button type="button" className="registration-primary" disabled={disabled || busy || cameraOpen} onClick={startCamera}>
            {photo ? <RotateCcw size={19} /> : <Camera size={19} />}{starting ? 'Opening camera…' : photo ? 'Retake Photo' : liveCameraAvailable ? 'Open Front Camera' : 'Take Face Photo'}
          </button>
          <button type="button" className="registration-secondary" disabled={disabled || busy} onClick={() => input.current.click()}><Upload size={19} />Upload Face Photo</button>
          {(cameraOpen || starting) && <button type="button" className="registration-secondary" disabled={processing} onClick={stopCamera}>Cancel Camera</button>}
        </div>
        <input ref={input} type="file" accept="image/jpeg,image/png" className="registration-sr-only" aria-label="Upload face photo" onChange={upload} tabIndex={-1} />
        <input ref={nativeCamera} type="file" accept="image/jpeg,image/png" capture="user" className="registration-sr-only" aria-label="Take a face photo with the device camera" onChange={upload} tabIndex={-1} />
        {!liveCameraAvailable && <p className="face-photo-hint">Your device camera or photo picker will open. Use the front camera, then review the photo here.</p>}
        <p className="face-photo-hint">JPG or PNG, up to 8 MB. Review your photo, then select Next.</p>
        {error && <p className="registration-error" role="alert">{error}</p>}
      </div>
    </div>
  )
}
