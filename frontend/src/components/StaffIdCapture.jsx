import { useEffect, useRef, useState } from 'react'
import { Camera, FileText, IdCard, RotateCcw, RotateCw, ScanLine, UploadCloud } from 'lucide-react'
import { recognizeIdImage, rotateIdPhoto, validateIdPhotoFile, warmIdOcrReader } from '../services/idOcrRuntime'
import { supportsLiveCamera } from '../services/cameraCapture'
import IdCameraDialog from './IdCameraDialog'

const readLabels = [
  ['first_name', 'First Name'],
  ['middle_initial', 'Middle Initial'],
  ['last_name', 'Last Name'],
  ['staff_id_number', 'Staff ID Number'],
  ['office', 'Office / Unit'],
]

export default function StaffIdCapture({ photo, details, detectedPosition, selectedRole, onPhoto, onRead, onRetake, onBusyChange, disabled = false }) {
  const [camera, setCamera] = useState(false)
  const [reading, setReading] = useState(false)
  const [notice, setNotice] = useState('')
  const [progress, setProgress] = useState(0)
  const [rawText, setRawText] = useState('')
  const preview = useRef(null)
  const picker = useRef(null)
  const job = useRef(null)
  const liveCameraAvailable = supportsLiveCamera()

  useEffect(() => { void warmIdOcrReader().catch(() => {}) }, [])

  useEffect(() => {
    if (!photo || !preview.current) return undefined
    const element = preview.current
    const url = URL.createObjectURL(photo)
    element.src = url
    return () => {
      element.removeAttribute('src')
      URL.revokeObjectURL(url)
    }
  }, [photo])

  useEffect(() => () => {
    if (job.current) {
      job.current.cancelled = true
      job.current.controller.abort()
    }
  }, [])

  async function processPhoto(file, rotation = 0) {
    if (job.current) return
    try { validateIdPhotoFile(file) } catch (error) { setNotice(error.message); return }
    const current = { cancelled: false, controller: new AbortController() }
    job.current = current
    onBusyChange(true)
    setReading(true)
    setNotice('')
    setProgress(0)
    setRawText('')
    let accepted = false
    try {
      const input = rotation ? await rotateIdPhoto(file, rotation) : file
      if (current.cancelled) return
      const result = await recognizeIdImage(input, { kind: 'staff', signal: current.controller.signal,
        onValidated: () => { accepted = true; onPhoto(input); setCamera(false) },
        onProgress: (status) => { if (!current.cancelled) setProgress((value) => Math.max(value, status.progress)) },
        onPartial: (partial) => {
          if (current.cancelled || job.current !== current) return
          const extracted = Object.fromEntries(Object.entries(partial.fields).filter(([key]) => !['position', 'nameNeedsReview'].includes(key)))
          onRead(extracted, partial.fields.position)
        },
      })
      if (current.cancelled || job.current !== current) return
      setRawText(result.text)
      const { position: detectedPosition, nameNeedsReview, ...extracted } = result.fields
      onRead(extracted, detectedPosition)
      setNotice(Object.values(extracted).some(Boolean) || detectedPosition
        ? result.partial ? 'The readable details were saved. Review them and fill in any missing text, or choose Read Again.' : nameNeedsReview || result.detailConflict || result.confidence < 60 ? 'Some text was uncertain. Check every extracted name and ID number against the photo before continuing.' : 'Review the extracted details and fill in anything missing.'
        : result.text.trim() ? 'Text was detected, but the staff details could not be matched. Try a closer, sharper photo of the printed name and ID number, or enter them on the next step.' : 'No details could be read. Try a clearer photo, or enter them manually on the next step.')
    } catch (error) {
      if (!current.cancelled) setNotice(accepted
        ? `${error.message || 'The ID could not be read.'} The photo was saved; you can enter the details manually on the next step.`
        : error.message || 'This photo could not be opened. Choose another JPG or PNG.')
    } finally {
      if (job.current === current) job.current = null
      if (!current.cancelled) {
        setReading(false)
        onBusyChange(false)
      }
    }
  }

  const skipReading = () => {
    const current = job.current
    if (!current) return
    current.cancelled = true
    current.controller.abort()
    job.current = null
    setReading(false)
    onBusyChange(false)
    setNotice('Enter the details from your uploaded ID on the next step.')
  }

  return (
    <div className="registration-scan">
      <div className="registration-scan-source">
        <div className="registration-scan-actions">
          <button type="button" className="registration-primary" disabled={disabled || camera || reading} onClick={() => {
            setNotice('')
            setCamera(true)
          }}><Camera size={18} /> {liveCameraAvailable ? 'Scan with Camera' : 'Take ID Photo'}</button>
          <button type="button" className="registration-secondary" disabled={disabled || reading} onClick={() => picker.current.click()}>
            <UploadCloud size={18} /> Upload a Photo
          </button>
          <input hidden type="file" ref={picker} accept="image/jpeg,image/png" onChange={(event) => {
            const file = event.target.files[0]
            if (file) void processPhoto(file)
            event.target.value = ''
          }} />
        </div>
        <div className="registration-id-frame">
          {photo
            ? <img ref={preview} alt="Your submitted CHO staff ID" />
            : <div><IdCard size={50} /><span>Camera preview or uploaded ID</span></div>}
        </div>
        {!camera && photo && !reading && <button type="button" className="registration-secondary registration-capture" disabled={disabled} onClick={() => void processPhoto(photo)}><ScanLine size={17} />Read Again</button>}
        {!camera && photo && !reading && <div className="registration-rotation-actions"><button type="button" className="registration-secondary" disabled={disabled} onClick={() => void processPhoto(photo, -1)}><RotateCcw size={17} />Rotate left</button><button type="button" className="registration-secondary" disabled={disabled} onClick={() => void processPhoto(photo, 1)}><RotateCw size={17} />Rotate right</button></div>}
        {!camera && photo && !reading && <button type="button" className="registration-secondary registration-capture" disabled={disabled} onClick={() => {
          setNotice('')
          setRawText('')
          onRetake()
        }}><RotateCcw size={17} /> Retake</button>}
      </div>
      <div className="registration-scan-details">
        <h3><FileText size={21} /> Extracted Information</h3>
        <dl>
          {readLabels.map(([key, label]) => <div key={key}><dt>{label}</dt><dd>{details[key] || '—'}</dd></div>)}
          <div><dt>{detectedPosition ? 'Position / Role' : 'Selected Role'}</dt><dd>{detectedPosition || selectedRole}</dd></div>
        </dl>
        <p role="status">{reading ? `Reading your ID… ${progress}%` : notice || 'Review the extracted information. You can edit the details on the next step.'}</p>
        {reading && <progress max="100" value={progress} aria-label="Staff ID reading progress" />}
        {rawText && <details className="registration-ocr-text"><summary>Recognized text</summary><pre>{rawText}</pre></details>}
        {reading && photo && <button type="button" className="registration-secondary registration-capture" onClick={skipReading}>Enter Details Manually</button>}
      </div>
      {camera && <IdCameraDialog title="Capture CHO staff ID" onClose={() => setCamera(false)} onCapture={(file) => {
        setCamera(false)
        void processPhoto(file)
      }} />}
    </div>
  )
}
