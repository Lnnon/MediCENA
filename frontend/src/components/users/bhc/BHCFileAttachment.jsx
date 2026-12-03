import { useEffect, useRef, useState } from 'react'
import { Camera, FileText, Upload, X } from 'lucide-react'
import { supportsLiveCamera } from '../../../services/cameraCapture'

const supportedFiles = /\.(pdf|jpe?g|png|webp)$/i
const uploadTypes = '.pdf,.jpg,.jpeg,.png,.webp'
const cameraTypes = 'image/jpeg,image/png,image/webp'

export default function BHCFileAttachment({ file, onChange, cameraOpen, onCameraChange, disabled, documentName = 'prescription', label = 'Prescription file', renderPreview }) {
  const upload = useRef(null)
  const nativeCamera = useRef(null)
  const video = useRef(null)
  const photo = useRef(null)
  const [ready, setReady] = useState(false)
  const [capturing, setCapturing] = useState(false)
  const [error, setError] = useState('')
  const [useDeviceCamera, setUseDeviceCamera] = useState(false)

  useEffect(() => {
    const image = photo.current
    if (!image || !file) return
    const url = URL.createObjectURL(file)
    image.src = url
    return () => URL.revokeObjectURL(url)
  }, [file, cameraOpen])

  useEffect(() => {
    if (!cameraOpen) return
    let active = true
    let stream
    const stop = () => stream?.getTracks().forEach((track) => track.stop())
    const cameraError = () => {
      if (!active) return
      setUseDeviceCamera(true)
      setError('Camera preview is unavailable. Select Take Photo to use your device camera, or upload the file.')
      onCameraChange(false)
    }

    async function start() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        })
        if (!active) { stop(); return }
        const frame = video.current
        frame.srcObject = stream
        await frame.play()
        if (active) {
          setReady(true)
          stream.getVideoTracks().forEach((track) => track.addEventListener('ended', cameraError, { once: true }))
        }
      } catch {
        stop()
        cameraError()
      }
    }

    void start()
    return () => { active = false; stop() }
  }, [cameraOpen, onCameraChange])

  const chooseFile = (event) => {
    const selected = event.target.files?.[0]
    event.target.value = ''
    if (!selected) return
    if (!supportedFiles.test(selected.name)) {
      setError('Choose a PDF, JPG, PNG, or WebP file.')
      return
    }
    if (selected.size > 10 * 1024 * 1024) {
      setError('Choose a file of 10 MB or less.')
      return
    }
    setError('')
    onChange(selected)
  }

  const startCamera = () => {
    setError('')
    setReady(false)
    setCapturing(false)
    if (supportsLiveCamera() && !useDeviceCamera) onCameraChange(true)
    else nativeCamera.current.click()
  }

  const capture = () => {
    const frame = video.current
    if (!frame?.videoWidth || capturing) return
    setCapturing(true)
    const canvas = document.createElement('canvas')
    canvas.width = frame.videoWidth
    canvas.height = frame.videoHeight
    const context = canvas.getContext('2d')
    if (!context) {
      setCapturing(false)
      setError('Unable to prepare the photo. Try again or upload the file.')
      return
    }
    context.drawImage(frame, 0, 0)
    canvas.toBlob((blob) => {
      if (video.current !== frame) return
      setCapturing(false)
      if (!blob) {
        setError('Unable to prepare the photo. Try again or upload the file.')
        return
      }
      onChange(new File([blob], `${documentName}.jpg`, { type: 'image/jpeg' }))
      onCameraChange(false)
    }, 'image/jpeg', .92)
  }

  return (
    <div role="group" aria-label={label} className="bhc-prescription-attachment">
      <span>{label}</span>
      <input ref={upload} type="file" accept={uploadTypes} hidden aria-label={`Upload ${documentName} file`} disabled={disabled} onChange={chooseFile} />
      <input ref={nativeCamera} type="file" accept={cameraTypes} capture="environment" hidden
        aria-label={`Take a ${documentName} photo with the device camera`} disabled={disabled} onChange={chooseFile} />
      {cameraOpen ? (
        <>
          <video ref={video} playsInline muted autoPlay aria-label={`${label} camera preview`} />
          {!ready && <p role="status">Starting camera…</p>}
          <div className="bhc-prescription-attachment-actions">
            <button className="mc-modal-button mc-modal-primary" type="button" disabled={!ready || capturing} onClick={capture}>
              <Camera size={16} aria-hidden="true" /> Capture Photo
            </button>
            <button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onCameraChange(false)}>Cancel Camera</button>
          </div>
        </>
      ) : (
        <div className="bhc-prescription-attachment-actions">
          <button className="mc-modal-button mc-modal-secondary" type="button" disabled={disabled} onClick={startCamera}>
            <Camera size={16} aria-hidden="true" /> Take Photo
          </button>
          <button className="mc-modal-button mc-modal-secondary" type="button" disabled={disabled} onClick={() => upload.current.click()}>
            <Upload size={16} aria-hidden="true" /> Upload File
          </button>
        </div>
      )}
      {!cameraOpen && renderPreview?.(file)}
      {!cameraOpen && file && (
        <>
          {!renderPreview && /\.(jpe?g|png|webp)$/i.test(file.name) && <img ref={photo} alt={`Attached ${documentName} preview`} />}
          <div className="bhc-prescription-attachment-file">
            <FileText size={16} aria-hidden="true" />
            <span role="status">{file.name}</span>
            <button className="mc-modal-button mc-modal-secondary mc-modal-icon-button" type="button" disabled={disabled}
              aria-label={`Remove ${documentName} attachment`} onClick={() => { setError(''); onChange(null) }}>
              <X size={16} aria-hidden="true" />
            </button>
          </div>
        </>
      )}
      {error && <p className="patient-alert" role="alert">{error}</p>}
    </div>
  )
}
