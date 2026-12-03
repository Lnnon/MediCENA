import StatusBadge from '../shared/StatusBadge'
import { useEffect, useId, useRef, useState } from 'react'
import { ExternalLink, FileText, Info, Maximize, Minimize, Package, Pill, Search, ZoomIn, ZoomOut } from 'lucide-react'
import { fetchMedicineInventory, fetchPatientPrescription, hasUsableMedicineStock } from '../../../services/medicines'
import { compareStockLotExpiry } from '../../../services/medicineStockLots'
import pollWhileVisible from '../shared/pollWhileVisible'
import './BHCPrescriptionReview.css'

const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/bmp', 'image/avif'])
const zoomLevels = [75, 100, 125, 150, 200]
const manilaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Manila' })
const expiryDate = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC' })
const number = new Intl.NumberFormat('en-PH')
const genericRequests = new Set(['', 'prescription request', 'walk-in medicine request'])

export function PrescriptionFilePreview({ requestId, hasPrescription, fetchPrescription = fetchPatientPrescription, showOpenInNewTab = false }) {
  return <DocumentFilePreview requestId={requestId} hasFile={hasPrescription} fetchFile={fetchPrescription} documentName="prescription"
    heading="Prescription (Uploaded File)" emptyMessage="No prescription was uploaded for this request." showOpenInNewTab={showOpenInNewTab} />
}

export function DocumentFilePreview({ localFile, requestId, hasFile, fetchFile, documentName, heading, emptyMessage, showOpenInNewTab = false }) {
  const panel = useRef(null)
  const [file, setFile] = useState(null)
  const [error, setError] = useState('')
  const [zoom, setZoom] = useState(100)
  const [isExpanded, setIsExpanded] = useState(false)
  const hasDocument = Boolean(localFile || hasFile)

  useEffect(() => {
    if (!hasDocument) return
    const controller = new AbortController()
    let url

    const pendingFile = localFile ? Promise.resolve(localFile) : fetchFile(requestId, controller.signal)
    pendingFile.then((blob) => {
      if (controller.signal.aborted) return
      const canPreview = blob.type === 'application/pdf' || imageTypes.has(blob.type)
      url = URL.createObjectURL(canPreview ? blob : new Blob([blob], { type: 'application/octet-stream' }))
      setFile({ url, type: blob.type, canPreview })
      setError('')
    }).catch(() => {
      if (!controller.signal.aborted) setError(`Unable to load the uploaded ${documentName}.`)
    })

    return () => {
      controller.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [requestId, hasDocument, fetchFile, localFile, documentName])

  const isPdf = file?.type === 'application/pdf'
  const zoomIndex = zoomLevels.indexOf(zoom)

  return (
    <section ref={panel} className={`bhc-prescription-file${isExpanded ? ' is-expanded' : ''}`} aria-label={`Uploaded ${documentName}`}>
      {heading && <h3><FileText size={16} aria-hidden="true" /> {heading}</h3>}
      {hasDocument && file?.canPreview && !error ? (
        <>
          <div className="bhc-prescription-file-tools">
            {!isPdf && (
              <>
                <span className="bhc-prescription-page-number">1 / 1</span>
                <div className="bhc-prescription-zoom-controls">
                  <button type="button" aria-label="Zoom out" disabled={zoomIndex === 0} onClick={() => setZoom(zoomLevels[zoomIndex - 1])}><ZoomOut size={16} /></button>
                  <select aria-label={`Zoom ${documentName}`} value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
                    {zoomLevels.map((level) => <option key={level} value={level}>{level}%</option>)}
                  </select>
                  <button type="button" aria-label="Zoom in" disabled={zoomIndex === zoomLevels.length - 1} onClick={() => setZoom(zoomLevels[zoomIndex + 1])}><ZoomIn size={16} /></button>
                </div>
              </>
            )}
            <div className="bhc-prescription-preview-actions">
              <button type="button" aria-label={isExpanded ? 'Restore preview size' : `Expand ${documentName} preview`} aria-expanded={isExpanded}
                onClick={() => {
                  if (!isExpanded) panel.current.scrollIntoView({ block: 'nearest' })
                  setIsExpanded((current) => !current)
                }}>
                {isExpanded ? <Minimize size={16} /> : <Maximize size={16} />}
              </button>
              {showOpenInNewTab && (
                <a href={file.url} target="_blank" rel="noopener noreferrer" aria-label={`Open ${documentName} in a new tab`}>
                  <ExternalLink size={16} />
                </a>
              )}
            </div>
          </div>
          {isPdf ? (
            <iframe className="bhc-prescription-pdf" title={`Uploaded ${documentName} PDF`} src={file.url} />
          ) : (
            <div className="bhc-prescription-image-view" tabIndex={0} aria-label={`Preview ${documentName} image`}>
              <img alt={`Uploaded ${documentName}`} src={file.url} style={{ width: `${zoom}%`, '--prescription-scale': zoom / 100 }}
                onError={() => setError('Unable to display the uploaded image.')} />
            </div>
          )}
        </>
      ) : (
        <div className="bhc-prescription-preview-message">
          <p role={error ? 'alert' : 'status'}>
            {hasDocument ? error || (file ? 'This file format cannot be previewed.' : `Loading ${documentName}…`) : emptyMessage}
          </p>
          {hasDocument && file && <a className="bhc-request-sheet-button" href={file.url} download={localFile?.name || `${documentName}-${requestId}`}>Download {documentName}</a>}
        </div>
      )}
    </section>
  )
}

export function PrescriptionMedicineStocks({ medicineName }) {
  const [inventory, setInventory] = useState(null)
  const [loadError, setLoadError] = useState(false)

  useEffect(() => {
    let active = true
    const stop = pollWhileVisible(async () => {
      try {
        const rows = await fetchMedicineInventory()
        if (active) {
          setInventory(rows)
          setLoadError(false)
        }
      } catch {
        if (active) setLoadError(true)
      }
    }, 15000)
    return () => { active = false; stop() }
  }, [])

  return <MedicineStocksPanel medicineName={medicineName} inventory={inventory} loadError={loadError} />
}

export function MedicineStocksPanel({ medicineName, inventory, facility = 'BHC', loadError = false, renderLotAction, children }) {
  const heading = useId()
  const [search, setSearch] = useState(() => genericRequests.has(medicineName.trim().toLowerCase()) ? '' : medicineName)
  const query = search.trim().toLowerCase().split(/\s+/)
  const rows = inventory?.filter((item) => {
    const text = `${item.name} ${item.type} ${item.dosage}`.toLowerCase()
    return query.every((word) => text.includes(word))
  }).sort((left, right) => Number(hasUsableMedicineStock(right)) - Number(hasUsableMedicineStock(left)) || compareStockLotExpiry(left, right))
  const today = manilaDate.format(new Date())

  return (
    <section aria-labelledby={heading} className="bhc-prescription-stocks">
      <div className="bhc-prescription-stocks-heading">
        <h3 id={heading}><Package size={17} aria-hidden="true" /> Medicine Stocks</h3>
        <span><Info size={15} aria-hidden="true" /> Check stock and expiry to decide availability.</span>
      </div>
      <label className="bhc-prescription-stock-search"><Search size={15} aria-hidden="true" />
        <input type="search" aria-label={`Search ${facility} medicine stocks`} placeholder="Search medicine, form, or strength" value={search} onChange={(event) => setSearch(event.target.value)} />
      </label>
      {loadError && <p className="bhc-prescription-stock-message" role="alert">Unable to refresh {facility} medicine stock.</p>}
      {rows?.length ? (
        <div className="bhc-prescription-stock-scroll" tabIndex={0} role="region" aria-label={`${facility} medicine stock table`}>
          <table>
            <thead><tr>
              <th scope="col">Medicine</th><th scope="col">Form / Strength</th><th scope="col">Recorded Stock</th><th scope="col">Expiry</th><th scope="col">Status</th>
              {renderLotAction && <th className="bhc-prescription-stock-action" scope="col">Action</th>}
            </tr></thead>
            <tbody>
              {rows.map((item) => {
                const status = item.expiry && item.expiry < today ? 'Expired' : item.stocks <= 0 ? 'Out of stock' : item.expiry ? 'Available' : 'Check expiry'
                return (
                  <tr key={item.backendId}>
                    <th scope="row"><Pill size={15} aria-hidden="true" /> {item.name}</th>
                    <td>
                      {item.type} · {item.dosage}
                      {renderLotAction && item.batch && <small className="bhc-prescription-stock-batch">Batch {item.batch}</small>}
                    </td>
                    <td><strong>{number.format(item.stocks)}</strong></td>
                    <td>{item.expiry ? expiryDate.format(new Date(item.expiry)) : '—'}</td>
                    <td><StatusBadge status={status} /></td>
                    {renderLotAction && <td className="bhc-prescription-stock-action">{renderLotAction(item) || '—'}</td>}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : !loadError && (
        <p className="bhc-prescription-stock-message" role="status">
          {!inventory ? `Loading ${facility} medicine stock…` : inventory.length
            ? `No ${facility} inventory matches your search.`
            : `No medicines are recorded in this ${facility} inventory.`}
        </p>
      )}
      {children}
    </section>
  )
}
