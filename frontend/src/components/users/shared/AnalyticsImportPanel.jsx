import { useSuccessToast } from './appToast'
import { useEffect, useState } from 'react'
import { Download, Upload } from 'lucide-react'
import { analyticsError, downloadAnalyticsTemplate, fetchAnalyticsImports, importAnalyticsCsv } from '../../../services/gis'

export default function AnalyticsImportPanel({ selectedId, onSelect }) {
  const showSuccessToast = useSuccessToast()
  const [batches, setBatches] = useState([])
  const [open, setOpen] = useState(false)
  const [mode, setMode] = useState('test')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  useEffect(() => {
    let active = true
    fetchAnalyticsImports().then((rows) => { if (active) setBatches(rows) }).catch(() => {})
    return () => { active = false }
  }, [])
  const download = async (test) => {
    setMessage('')
    try {
      const file = await downloadAnalyticsTemplate(test)
      const url = URL.createObjectURL(file)
      const link = document.createElement('a')
      link.href = url
      link.download = test ? 'medicena_test_data.csv' : 'medicena_import_template.csv'
      link.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (error) { setMessage(analyticsError(error, 'Unable to download the CSV.')) }
  }
  const submit = async (event) => {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    data.set('mode', mode)
    if (data.get('verified')) data.set('verified', 'true')
    if (data.get('coverage_verified')) data.set('coverage_verified', 'true')
    setBusy(true)
    setMessage('')
    try {
      const batch = await importAnalyticsCsv(data)
      setBatches((rows) => [batch, ...rows])
      if (batch.is_test) onSelect(String(batch.id))
      else onSelect('')
      showSuccessToast(batch.is_test ? 'Test CSV imported.' : 'Verified disease reports imported into GIS.')
      if (!batch.is_test) setMessage('Review and verify the updated source series before forecasting.')
      setOpen(false)
    } catch (error) { setMessage(analyticsError(error, 'Unable to import the CSV. Check the required columns and values.')) }
    finally { setBusy(false) }
  }
  const loadSample = async () => {
    setBusy(true)
    setMessage('')
    try {
      const file = await downloadAnalyticsTemplate(true)
      const data = new FormData()
      data.set('file', file, 'medicena_test_data.csv')
      data.set('mode', 'test')
      data.set('name', '36-month disease and medicine test')
      const batch = await importAnalyticsCsv(data)
      setBatches((rows) => [batch, ...rows])
      onSelect(String(batch.id))
      showSuccessToast('Sample dataset loaded.')
      setMessage('Review the analytics below, then click Explore Forecasts to test predictions and medicine planning.')
    } catch (error) { setMessage(analyticsError(error, 'Unable to load the sample dataset.')) }
    finally { setBusy(false) }
  }
  return <article className="aw-card aw-import-panel">
    <div className="aw-import-toolbar">
      <label>Data source<select aria-label="Analytics data source" value={selectedId || ''} onChange={(event) => onSelect(event.target.value)}><option value="">Live GIS case reports</option>{batches.filter((row) => row.is_test && row.status === 'ready').map((row) => <option value={row.id} key={row.id}>TEST · {row.name}</option>)}</select></label>
      <button type="button" className="aw-button" onClick={() => setOpen(!open)} aria-expanded={open}><Upload size={16} />Import CSV</button>
      <button type="button" className="aw-button" onClick={() => download(true)}><Download size={16} />Download test data</button>
      <button type="button" className="aw-button aw-button-primary" disabled={busy} onClick={loadSample}>{busy ? 'Loading…' : 'Load sample test'}</button>
    </div>
    {selectedId && <p className="aw-test-notice" role="status"><strong>DEMO DATA</strong> · Synthetic case records stay separate from live GIS and inventory. CHO review decisions and demo in-app advisories are saved with this dataset; demo advisories do not queue SMS.</p>}
    {message && <p className="aw-feedback" role="status">{message}</p>}
    {open && <form onSubmit={submit} className="aw-import-form">
      <p>Upload a UTF-8 CSV using the supplied column format. Every row contains an actual monthly case total; medicine usage is optional. Maximum 5,000 rows / 2 MB.</p>
      <div className="aw-import-fields">
        <label>Import destination<select value={mode} onChange={(event) => setMode(event.target.value)}><option value="test">Isolated test workspace</option><option value="verified">Live GIS · verified CHO disease reports</option></select></label>
        <label>Dataset name<input name="name" maxLength={150} defaultValue="Analytics test run" required /></label>
        <label>CSV file<input name="file" type="file" accept=".csv,text/csv" required /></label>
        <label>Source reference<input name="source_reference" maxLength={255} required={mode === 'verified'} placeholder={mode === 'test' ? 'Synthetic test data' : 'CHO register or approved report reference'} /></label>
      </div>
      {mode === 'verified' && <><p>Live imports require valid GIS disease/purok IDs and existing BHC/medicine IDs. Existing case-report months are never overwritten. Official monthly usage replaces overlapping in-app usage totals for forecasting; it does not create patient dispensing transactions.</p><label className="aw-import-confirm"><input type="checkbox" name="verified" required />I verified these CHO reports and medicine usage totals and authorize the live import.</label><label className="aw-import-confirm"><input type="checkbox" name="coverage_verified" />The paired case and medicine totals cover the same BHC service population and reporting periods. Use them to fit the case-to-medicine model.</label></>}
      <div className="aw-header-actions"><button type="button" className="aw-button" onClick={() => download(false)}>Download blank template</button><button className="aw-button aw-button-primary" disabled={busy}>{busy ? 'Importing…' : mode === 'test' ? 'Import into test workspace' : 'Import verified disease reports'}</button></div>
    </form>}
  </article>
}
