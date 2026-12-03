import { useSuccessToast } from '../shared/appToast'
import { useEffect, useEffectEvent, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Camera, Upload, ScanLine, X, Loader2, RotateCcw, RotateCw, CheckCircle2, Eye, Image as ImageIcon, FileText, Info, UserRound, Minus, Plus, Maximize2, Minimize2, Check } from 'lucide-react'
import { ID_TYPES, OCR_FIELD_LABELS, applyIdFields, hasIdFieldConflicts, parseIdDate } from '../../../services/idOcr'
import { recognizeIdImage, rotateIdPhoto, warmIdOcrReader } from '../../../services/idOcrRuntime'
import { supportsLiveCamera } from '../../../services/cameraCapture'
import './PatientIdScanner.css'

const MAX_BYTES = 8 * 1024 * 1024
const previewTabs = [{ id: 'preview', label: 'Preview', icon: Eye }, { id: 'text', label: 'Extracted Text', icon: FileText }]

function ScannerDialog({ formRef, onClose }) {
  const dialog = useRef(null)
  const video = useRef(null)
  const operation = useRef(null)
  const alive = useRef(false)
  const busy = useRef(false)
  const photoRequest = useRef(0)
  const [type, setType] = useState('philhealth')
  const [method, setMethod] = useState(null)
  const [image, setImage] = useState(null)
  const [cameras, setCameras] = useState([])
  const [device, setDevice] = useState('')
  const [cameraAttempt, setCameraAttempt] = useState(0)
  const [useDeviceCamera, setUseDeviceCamera] = useState(false)
  const [ready, setReady] = useState(false)
  const [processing, setProcessing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [progressText, setProgressText] = useState('Preparing ID reader')
  const [error, setError] = useState('')
  const [review, setReview] = useState(null)
  const [replace, setReplace] = useState(false)
  const [confidence, setConfidence] = useState(null)
  const [nameNeedsReview, setNameNeedsReview] = useState(false)
  const [namesConfirmed, setNamesConfirmed] = useState(false)
  const [focusText, setFocusText] = useState(false)
  const [crop, setCrop] = useState({ left: 30, top: 25, width: 45, height: 50 })
  const [recognizedText, setRecognizedText] = useState('')
  const [tab, setTab] = useState('preview')
  const [zoom, setZoom] = useState(100)
  const [expanded, setExpanded] = useState(false)
  const tabsId = useId()
  const fileInput = useRef(null)
  const nativeCamera = useRef(null)
  const liveCameraAvailable = supportsLiveCamera() && !useDeviceCamera

  useEffect(() => {
    alive.current = true
    void warmIdOcrReader().catch(() => {})
    dialog.current.showModal()
    return () => { alive.current = false; photoRequest.current += 1; operation.current?.abort(); operation.current = null }
  }, [])
  useEffect(() => () => { if (image?.url) URL.revokeObjectURL(image.url) }, [image])

  const loadPhoto = async (file) => {
    if (!file) return
    const request = ++photoRequest.current
    setError('')
    if (!['image/jpeg', 'image/png'].includes(file.type)) { setError('Choose a JPG or PNG photo.'); return }
    if (file.size > MAX_BYTES) { setError('Photo is too large. Choose one smaller than 8 MB.'); return }
    let bitmap
    try {
      bitmap = await createImageBitmap(file)
      if (bitmap.width < 200 || bitmap.height < 100 || bitmap.width * bitmap.height > 24000000) throw new Error('size')
      if (alive.current && request === photoRequest.current) {
        setReview(null); setRecognizedText(''); setNamesConfirmed(false); setConfidence(null)
        setFocusText(false)
        setZoom(100); setTab('preview')
        setImage({ blob: file, url: URL.createObjectURL(file) })
      }
    } catch { if (alive.current && request === photoRequest.current) setError('This photo is damaged, too small, or too large to read. Choose a clear ID photo.') }
    finally { bitmap?.close() }
  }

  useEffect(() => {
    if (method !== 'camera' || image) return undefined
    let active = true
    let stream
    const start = async () => {
      try {
        if (!supportsLiveCamera()) throw new Error('secure')
        stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: device ? { deviceId: { exact: device }, width: { ideal: 1920 }, height: { ideal: 1080 } } : { width: { ideal: 1920 }, height: { ideal: 1080 }, facingMode: { ideal: 'environment' } } })
        if (!active) { stream.getTracks().forEach((track) => track.stop()); return }
        video.current.srcObject = stream
        await video.current.play()
        const devices = await navigator.mediaDevices.enumerateDevices()
        if (active) {
          setCameras(devices.filter((item) => item.kind === 'videoinput')); setReady(true)
          stream.getVideoTracks().forEach((track) => { track.onended = () => { if (active) { setReady(false); setError('Camera disconnected. Reconnect it, select another camera, or upload a photo.') } } })
        }
      } catch (failure) {
        stream?.getTracks().forEach((track) => track.stop())
        if (!active) return
        setUseDeviceCamera(true)
        setMethod(null)
        setError(failure.name === 'NotAllowedError'
          ? 'Camera preview permission was denied. Select Take ID Photo to use your device camera, or upload an image.'
          : 'Camera preview is unavailable. Select Take ID Photo to use your device camera, or upload an image.')
      }
    }
    void start()
    return () => { active = false; stream?.getTracks().forEach((track) => track.stop()) }
  }, [method, device, image, cameraAttempt])

  const readImage = async (blob, readCrop = null) => {
    if (!blob || !type) return
    operation.current?.abort()
    busy.current = true; setProcessing(true); setError(''); setProgress(0); setReview(null); setRecognizedText('')
    setNameNeedsReview(false); setNamesConfirmed(false)
    const controller = new AbortController()
    operation.current = controller
    try {
      const result = await recognizeIdImage(blob, { type, crop: readCrop, signal: controller.signal,
        onPartial: (partial) => {
          if (!alive.current || controller.signal.aborted || operation.current !== controller) return
          setReview(Object.fromEntries(Object.keys(OCR_FIELD_LABELS).map((key) => [key, partial.fields[key] || ''])))
          setRecognizedText(partial.text)
        },
        onProgress: (status) => {
          if (alive.current && operation.current === controller) {
            setProgress((value) => Math.max(value, status.progress)); setProgressText(status.message)
          }
        },
      })
      if (!alive.current || controller.signal.aborted || operation.current !== controller) return
      const parsed = result.fields
      const fields = Object.fromEntries(Object.keys(OCR_FIELD_LABELS).map((key) => [key, parsed[key] || '']))
      const form = formRef.current
      const existingConflict = form && hasIdFieldConflicts(form, fields)
      setConfidence(result.confidence)
      setRecognizedText(result.text)
      setReview(fields)
      setTab('preview')
      setNameNeedsReview(Boolean(parsed.nameNeedsReview)); setNamesConfirmed(false)
      if (!Object.values(fields).some(Boolean)) setError(result.text.trim() ? 'Text was read, but the ID labels or layout could not be matched. Check the Extracted Text tab, enter the correct details in the review fields, or try a sharper photo.' : 'No readable text was found. Retake a sharper photo with better lighting, or enter the details manually.')
      else if (existingConflict) setError('Some ID details differ from the registration form. Review both before replacing existing entries.')
      else if (result.detailConflict || result.confidence < 60) setError('Some details were unclear. Check the extracted values against the ID.')
      else if (!fields.firstName || !fields.lastName) setError('The full name could not be read. Review and complete the missing details.')
    } catch (failure) {
      if (alive.current && !controller.signal.aborted) {
        setError(failure.message || 'Unable to read this ID. Try a clearer photo or enter the details manually.')
        setReview(Object.fromEntries(Object.keys(OCR_FIELD_LABELS).map((key) => [key, ''])))
      }
    } finally {
      if (operation.current === controller) { operation.current = null; busy.current = false; if (alive.current) setProcessing(false) }
    }
  }

  const readNewPhoto = useEffectEvent((blob) => { void readImage(blob) })
  useEffect(() => {
    let active = true
    if (image && type) queueMicrotask(() => { if (active && alive.current) readNewPhoto(image.blob) })
    return () => { active = false; operation.current?.abort() }
  }, [image, type])

  const rotate = async (direction) => {
    if (busy.current || !image) return
    busy.current = true; setProcessing(true); setProgress(0); setProgressText('Rotating photo')
    try {
      const rotated = await rotateIdPhoto(image.blob, direction)
      if (alive.current) await loadPhoto(rotated)
    } catch (failure) { if (alive.current) setError(failure.message || 'Unable to rotate this photo.') }
    finally { busy.current = false; if (alive.current) setProcessing(false) }
  }

  const capture = async () => {
    if (!video.current?.videoWidth || !ready) return
    const request = ++photoRequest.current
    const canvas = document.createElement('canvas')
    canvas.width = video.current.videoWidth; canvas.height = video.current.videoHeight
    canvas.getContext('2d').drawImage(video.current, 0, 0)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.95))
    canvas.width = 0; canvas.height = 0
    if (blob && alive.current && request === photoRequest.current) {
      setFocusText(false)
      setZoom(100); setTab('preview')
      setImage({ blob, url: URL.createObjectURL(blob) })
    }
  }

  const useFields = () => {
    if (!formRef.current || !review) return
    if (nameNeedsReview && !namesConfirmed) { setError('Review and confirm the suggested first and middle names before applying them.'); return }
    if (review.birthDate && !parseIdDate(review.birthDate)) { setError('Check the birth date. It must be a valid past or present date.'); return }
    if (review.philHealthId && !/^\d{1,12}$/.test(review.philHealthId)) { setError('Check the PhilHealth number. Use up to 12 digits.'); return }
    const changed = applyIdFields(formRef.current, review, replace)
    onClose({ applied: changed.length > 0, message: changed.length ? 'ID information applied' : 'Existing entries kept. No fields were changed.' })
  }

  const startCamera = () => {
    setError('')
    if (!liveCameraAvailable) {
      nativeCamera.current?.click()
      return
    }
    photoRequest.current += 1
    setReady(false); setImage(null); setReview(null); setRecognizedText(''); setError('')
    setMethod('camera'); setCameraAttempt((current) => current + 1)
  }

  const chooseFile = () => { fileInput.current.click() }
  const changeType = (event) => { setType(event.target.value); setReview(null); setRecognizedText(''); setError(''); setNamesConfirmed(false) }
  const choosing = !image && method !== 'camera'

  return createPortal(<dialog className={`mc-modal patient-id-dialog ${choosing ? 'is-chooser' : 'is-workspace'}`} ref={dialog} aria-labelledby="patient-id-title" onKeyDown={(event) => event.stopPropagation()} onCancel={(event) => { event.preventDefault(); onClose() }}>
    <header className="mc-modal-header patient-id-heading"><div className="patient-id-title-group">{!choosing && <span className="patient-id-title-icon"><ScanLine size={27} /></span>}<div><h2 id="patient-id-title">Scan Government ID</h2><p>Optional autofill only. {choosing ? 'Review extracted information before saving.' : 'This does not verify the ID’s authenticity.'}</p></div></div><button className="mc-modal-close" type="button" aria-label="Close ID scanner" onClick={() => onClose()}><X size={20} /></button></header>
    <div className="mc-modal-body patient-id-body">
      <div className="patient-id-topbar"><label className="patient-id-type">ID Type<select aria-label="ID Type" value={type} onChange={changeType}>{ID_TYPES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {!choosing && <div className="patient-id-autofill-note"><Info size={20} /><p><strong>Autofill (optional)</strong>Select the ID type and capture or upload a clear image to extract the printed details. Review and correct the suggestions before applying them.</p></div>}
      </div>
      {error && <p className="patient-id-error" role="alert">{error}</p>}
      <input ref={fileInput} hidden type="file" accept="image/jpeg,image/png" aria-label="Upload government ID image" onChange={(event) => { const file = event.target.files?.[0]; if (file) { setMethod('upload'); void loadPhoto(file) } event.target.value = '' }} />
      <input ref={nativeCamera} hidden type="file" accept="image/jpeg,image/png" capture="environment" aria-label="Take a government ID photo with the device camera" onChange={(event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (file) { setMethod('upload'); void loadPhoto(file) }
      }} />
      {choosing ? <div className="patient-id-choices">
        <button type="button" className="patient-id-choice is-camera" onClick={startCamera}><Camera size={34} /><strong>{liveCameraAvailable ? 'Use Camera' : 'Take ID Photo'}</strong><span>Take a photo of the patient’s ID<br />{liveCameraAvailable ? 'using a connected camera.' : 'with your device camera or photo picker.'}</span></button>
        <button type="button" className="patient-id-choice" onClick={chooseFile}><ImageIcon size={34} /><strong>Upload Existing Image</strong><span>Select an ID photo from<br />your computer or device.</span></button>
      </div> : <div className={`patient-id-workspace ${expanded ? 'is-expanded' : ''}`}>
        <section className="patient-id-source" aria-label="ID image">
          {method === 'camera' && !image && <><div className="patient-id-camera"><video ref={video} autoPlay muted playsInline /><div className="patient-id-guide" /></div><p>Place your ID inside the frame. Keep the entire card visible.</p>{cameras.length > 1 && <label>Camera<select value={device} onChange={(event) => { setReady(false); setError(''); setDevice(event.target.value) }}><option value="">Default camera</option>{cameras.map((camera, index) => <option key={camera.deviceId} value={camera.deviceId}>{camera.label || `Camera ${index + 1}`}</option>)}</select></label>}<button className="mc-modal-button mc-modal-primary id-primary" type="button" disabled={!ready || processing} onClick={capture}><Camera size={16} />Capture and Read ID</button></>}
          {image && <>
            <div className="patient-id-tabs" role="tablist" aria-label="ID image and extracted text">{previewTabs.map(({ id, label, icon: Icon }, index) => <button key={id} id={`${tabsId}-${id}-tab`} role="tab" aria-selected={tab === id} aria-controls={`${tabsId}-${id}-panel`} tabIndex={tab === id ? 0 : -1} type="button" onClick={() => setTab(id)} onKeyDown={(event) => {
              const next = event.key === 'ArrowRight' ? (index + 1) % previewTabs.length : event.key === 'ArrowLeft' ? (index + previewTabs.length - 1) % previewTabs.length : null
              if (next != null) { event.preventDefault(); setTab(previewTabs[next].id); event.currentTarget.parentElement.children[next].focus() }
            }}><Icon size={16} />{label}</button>)}</div>
            <div role="tabpanel" id={`${tabsId}-${tab}-panel`} aria-labelledby={`${tabsId}-${tab}-tab`} className="patient-id-tab-panel">
              {tab === 'text' ? <pre className="patient-id-raw-text">{recognizedText || (processing ? 'Reading the printed details…' : 'No extracted text yet. Choose Read ID to try again, or enter details in the review fields.')}</pre> : <div className="patient-id-preview-scroll"><div className="patient-id-preview-frame" style={{ width: `${zoom}%` }}><img className="patient-id-preview" src={image.url} alt="Selected ID for local reading" />{focusText && <div className="patient-id-crop-guide" style={{ left: `${crop.left}%`, top: `${crop.top}%`, width: `${Math.min(crop.width, 100 - crop.left)}%`, height: `${Math.min(crop.height, 100 - crop.top)}%` }} />}</div></div>}
            </div>
            <div className="patient-id-image-tools"><button type="button" onClick={startCamera}><Camera size={15} />Retake</button><button type="button" onClick={chooseFile}><Upload size={15} />Upload Image</button><span className="patient-id-zoom"><button type="button" aria-label="Zoom out" disabled={tab !== 'preview' || zoom <= 50} onClick={() => setZoom((value) => Math.max(50, value - 25))}><Minus size={16} /></button><output>{tab === 'preview' ? zoom : 100}%</output><button type="button" aria-label="Zoom in" disabled={tab !== 'preview' || zoom >= 200} onClick={() => setZoom((value) => Math.min(200, value + 25))}><Plus size={16} /></button><button type="button" aria-label={expanded ? 'Restore preview size' : 'Expand preview'} aria-pressed={expanded} onClick={() => setExpanded((value) => !value)}>{expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}</button></span></div>
            <label className="patient-id-overwrite"><input type="checkbox" checked={focusText} disabled={processing} onChange={(event) => { setFocusText(event.target.checked); setTab('preview') }} />Focus on the name and birth-date area</label>{focusText && <div className="patient-id-crop-controls"><p>Include the printed labels and values in the blue box, then choose Read ID to read the selected area.</p>{[['left', 'Left'], ['top', 'Top'], ['width', 'Width'], ['height', 'Height']].map(([key, label]) => <label key={key}>{label}: {crop[key]}%<input type="range" min={key === 'left' || key === 'top' ? 0 : 10} max={key === 'left' || key === 'top' ? 90 : 100} value={crop[key]} disabled={processing} onChange={(event) => setCrop((current) => ({ ...current, [key]: Number(event.target.value) }))} /></label>)}</div>}
          </>}
          <div className="patient-id-source-actions">
            {method === 'camera' && !image && !ready && <button className="mc-modal-button mc-modal-secondary" type="button" onClick={startCamera}>Retry camera</button>}
            {image && <button className="mc-modal-button mc-modal-primary id-primary" type="button" disabled={processing} onClick={() => readImage(image.blob, focusText ? crop : null)}>Read ID</button>}
            {image && <><button className="mc-modal-button mc-modal-secondary" type="button" disabled={processing} onClick={() => rotate(-1)}><RotateCcw size={16} />Rotate left</button><button className="mc-modal-button mc-modal-secondary" type="button" disabled={processing} onClick={() => rotate(1)}><RotateCw size={16} />Rotate right</button></>}
            {!image && <button className="mc-modal-button mc-modal-secondary" type="button" disabled={processing} onClick={chooseFile}><Upload size={16} />Upload Existing Image</button>}
          </div>
        </section>
        {review ? <section className="patient-id-review"><div className="patient-id-review-ready"><CheckCircle2 size={23} /><div><strong>Review Extracted Information</strong><p>Review the suggestions below. Correct any missing or unclear details before applying them.</p></div></div><div className="patient-id-detected"><h3><UserRound size={20} />Detected Details</h3><div className="patient-id-review-fields">{Object.entries(OCR_FIELD_LABELS).filter(([key]) => key !== 'philHealthId' || type === 'philhealth').map(([key, label]) => <label key={key}>{label}{key === 'sex'
          ? <select aria-label={label} value={review[key]} onChange={(event) => setReview((current) => ({ ...current, sex: event.target.value }))}><option value="">Not read</option><option>Male</option><option>Female</option></select>
          : <input maxLength={key === 'contactNumber' ? 11 : key === 'philHealthId' ? 12 : 150} inputMode={['contactNumber', 'philHealthId'].includes(key) ? 'numeric' : undefined} type={key === 'birthDate' ? 'date' : key === 'contactNumber' ? 'tel' : 'text'} value={review[key]} onChange={(event) => setReview((current) => ({ ...current, [key]: ['contactNumber', 'philHealthId'].includes(key) ? event.target.value.replace(/[^0-9]/g, '').slice(0, key === 'contactNumber' ? 11 : 12) : event.target.value }))} />}</label>)}</div><small>{confidence == null ? 'Manually entered details.' : `OCR confidence: ${Math.round(confidence || 0)}%.`} Always review the details.</small></div><label className="patient-id-overwrite"><input type="checkbox" checked={replace} onChange={(event) => setReplace(event.target.checked)} />I confirm replacing already filled fields with the reviewed values.</label></section>
          : image && <section className="patient-id-review patient-id-review-pending" aria-live="polite"><ScanLine size={35} /><h3>{processing ? 'Reading ID details…' : 'Ready to read'}</h3><p>{processing ? 'The extracted information will appear here for your review.' : 'Choose Read ID to extract the printed information.'}</p></section>}
      </div>}
      {processing && <div className="patient-id-progress" role="status"><Loader2 size={18} />{progressText}… {progress}%<progress max="100" value={progress} />{progressText !== 'Rotating photo' && <button type="button" onClick={() => {
        operation.current?.abort(); setReview(Object.fromEntries(Object.keys(OCR_FIELD_LABELS).map((key) => [key, '']))); setConfidence(null); setError('Reading stopped. Enter or correct the details below.')
      }}>Enter Details Manually</button>}</div>}
      {review && nameNeedsReview && <div className="patient-id-error"><p>Some name text was ambiguous or contained OCR artifacts. Check and correct all suggested names above, especially compound names.</p><label className="patient-id-overwrite"><input type="checkbox" checked={namesConfirmed} onChange={(event) => setNamesConfirmed(event.target.checked)} />I have checked the first, middle, and last names against the ID.</label></div>}
      {!choosing && <p className="patient-id-privacy">ID images stay in this browser and are discarded when you close the scanner. Only clearly printed details are suggested. Missing details stay blank.</p>}
    </div>
    {!choosing && <footer className="mc-modal-actions"><button className="mc-modal-button mc-modal-secondary" type="button" onClick={() => onClose()}>Cancel</button>{review && <button className="mc-modal-button mc-modal-primary id-primary" type="button" disabled={processing || !Object.values(review).some(Boolean) || (nameNeedsReview && !namesConfirmed)} onClick={useFields}><Check size={17} />Use Extracted Info</button>}</footer>}
  </dialog>, document.body)
}

export default function PatientIdScanner({ formRef }) {
  const showSuccessToast = useSuccessToast()
  const [open, setOpen] = useState(false)
  const [notice, setNotice] = useState(null)
  const button = useRef(null)
  return <div className="patient-id-scan-control">
    <button ref={button} type="button" className="patient-id-scan-button" aria-haspopup="dialog" aria-expanded={open} onClick={() => { setOpen(true); setNotice(null) }}><ScanLine size={16} />Scan ID</button>
    {notice && <span className="patient-id-applied" role="status">{notice.message}</span>}
    {open && <ScannerDialog formRef={formRef} onClose={(result) => {
      setOpen(false)
      if (result?.applied) showSuccessToast(result.message)
      else setNotice(result || null)
      requestAnimationFrame(() => button.current?.focus())
    }} />}
  </div>
}
