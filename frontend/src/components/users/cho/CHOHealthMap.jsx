import { useEffect, useMemo, useRef, useState } from 'react'
import HealthHotspotLayer from '../shared/HealthHotspotLayer'
import { getBoundsFromGeoJson, getFeatureCenter, LUCENA_CENTER } from '../shared/healthMapGeometry'
import { CircleMarker, MapContainer, Popup, TileLayer, useMap } from 'react-leaflet'
import 'leaflet/dist/leaflet.css'
import '../shared/AnalyticsPlanning.css'
import { AlertTriangle, Info, SlidersHorizontal, Loader2, MapPin } from 'lucide-react'
import { fetchDiseases, fetchPurokDiseaseMap } from '../../../services/gis'
import { reportingToday } from '../shared/forecastDateRange'

const HOTSPOT_RADIUS = 28

function monthStartDate(month) {
  return month ? `${month}-01` : ''
}

function monthEndDate(month, today) {
  if (!month) return ''
  const [year, monthNumber] = month.split('-').map(Number)
  const lastDay = new Date(Date.UTC(year, monthNumber, 0)).getUTCDate()
  const monthEnd = `${month}-${String(lastDay).padStart(2, '0')}`
  return month === today.slice(0, 7) && monthEnd > today ? today : monthEnd
}

function monthLabel(month) {
  if (!month) return ''
  return new Date(`${month}-01T12:00:00`).toLocaleDateString('en-PH', { month: 'short', year: 'numeric' })
}

function getMapErrorMessage(error, fallback) {
  const detail = error?.response?.data?.detail
  return typeof detail === 'string' && detail.trim() ? detail : fallback
}

function getConcentrationLevel(cases, maximum) {
  if (!cases) return 'No cases'
  const ratio = cases / maximum
  if (ratio <= 0.2) return 'Low'
  if (ratio <= 0.4) return 'Moderate'
  if (ratio <= 0.6) return 'Elevated'
  if (ratio <= 0.8) return 'High'
  return 'Highest'
}

function FitGeoJsonBounds({ geoJson, focusCases }) {
  const map = useMap()
  const hasFitted = useRef(false)

  useEffect(() => {
    if (hasFitted.current) return
    const caseCenters = (geoJson?.features || []).filter((feature) => Number(feature.properties?.cases) > 0).map(getFeatureCenter).filter(Boolean)
    const bounds = focusCases && caseCenters.length ? caseCenters : getBoundsFromGeoJson(geoJson)
    if (bounds) {
      map.fitBounds(bounds, { padding: [48, 48], maxZoom: 15 })
      hasFitted.current = true
    }
  }, [geoJson, map, focusCases])

  return null
}

function LockLucenaBounds({ bounds }) {
  const map = useMap()

  useEffect(() => {
    if (!bounds) return
    map.setMaxBounds(bounds)
  }, [bounds, map])

  return null
}

function FocusSelectedBarangay({ barangay, boundaries, resetVersion }) {
  const map = useMap()
  const lastFocused = useRef('')
  const lastReset = useRef(resetVersion)

  useEffect(() => {
    if (lastReset.current === resetVersion) return
    const bounds = getBoundsFromGeoJson(boundaries)
    if (!bounds) return
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 15 })
    lastReset.current = resetVersion
    lastFocused.current = barangay
  }, [resetVersion, boundaries, barangay, map])

  useEffect(() => {
    if (!barangay) {
      lastFocused.current = ''
      return
    }
    if (lastFocused.current === barangay) return
    const features = (boundaries?.features || []).filter((feature) => feature.properties?.barangay === barangay)
    const bounds = getBoundsFromGeoJson({ features })
    if (!bounds) return
    map.fitBounds(bounds, { padding: [32, 32], maxZoom: 16 })
    lastFocused.current = barangay
  }, [barangay, boundaries, map])

  return null
}

function MapFilterPanel({ children }) {
  return <aside className="cho-filter-panel cho-health-map-panel"><h2><SlidersHorizontal size={16} />Disease Monitoring Filters</h2>{children}</aside>
}

function CHOHealthMap({ barangayScoped = false, initialBarangay = '', initialDiseaseId = '' }) {
  const [diseases, setDiseases] = useState([])
  const [selectedDiseaseId, setSelectedDiseaseId] = useState(initialDiseaseId)
  const [resetVersion, setResetVersion] = useState(0)
  const [selectedBarangay, setSelectedBarangay] = useState(initialBarangay)
  const [selectedPurokFid, setSelectedPurokFid] = useState('')
  const [startMonth, setStartMonth] = useState('')
  const [endMonth, setEndMonth] = useState('')
  const [baseGeoJson, setBaseGeoJson] = useState(null)
  const [diseaseGeoJson, setGeoJson] = useState(null)
  const [selectedLevel, setSelectedLevel] = useState('')

  const levelMaximum = useMemo(() => (diseaseGeoJson?.features || []).reduce(
    (maximum, feature) => Math.max(maximum, Number(feature.properties?.cases || 0)), 1,
  ), [diseaseGeoJson])

  const geoJson = useMemo(() => diseaseGeoJson && ({
    ...diseaseGeoJson,
    features: diseaseGeoJson.features.filter(({ properties }) =>
      (!selectedBarangay || properties?.barangay === selectedBarangay) &&
      (!selectedPurokFid || String(properties?.fid) === selectedPurokFid) &&
      (!selectedLevel || getConcentrationLevel(Number(properties?.cases || 0), levelMaximum) === selectedLevel)),
  }), [diseaseGeoJson, selectedBarangay, selectedPurokFid, selectedLevel, levelMaximum])

  const barangayCases = useMemo(() => {
    const totals = Object.create(null)
    for (const { properties } of diseaseGeoJson?.features || []) {
      const name = properties?.barangay
      totals[name] = (totals[name] || 0) + Number(properties?.cases || 0)
    }
    return totals
  }, [diseaseGeoJson])
  const [isLoading, setIsLoading] = useState(true)
  const [errorMessage, setErrorMessage] = useState('')
  const today = reportingToday()
  const dateRangeError = startMonth && endMonth && startMonth > endMonth
    ? 'The starting month must be on or before the ending month.'
    : ''
  const startDate = monthStartDate(startMonth)
  const endDate = monthEndDate(endMonth, today)

  const lucenaBounds = useMemo(() => getBoundsFromGeoJson(baseGeoJson), [baseGeoJson])

  const selectedDiseaseName = useMemo(() => {
    if (!selectedDiseaseId) return 'All diseases'
    return diseases.find((disease) => String(disease.id) === String(selectedDiseaseId))?.disease_name || 'Selected disease'
  }, [diseases, selectedDiseaseId])

  const barangays = useMemo(() => {
    const names = new Set()
    baseGeoJson?.features?.forEach((feature) => {
      if (feature.properties?.barangay) names.add(feature.properties.barangay)
    })
    return [...names].sort((first, second) => first.localeCompare(second))
  }, [baseGeoJson])

  const scopedBarangay = useMemo(() => {
    return geoJson?.scope?.barangay || baseGeoJson?.scope?.barangay || ''
  }, [baseGeoJson, geoJson])

  const puroks = useMemo(() => {
    return (diseaseGeoJson?.features || [])
      .filter((feature) => !selectedBarangay || feature.properties?.barangay === selectedBarangay)
      .map((feature) => ({
        fid: feature.properties?.fid,
        barangay: feature.properties?.barangay,
        purokName: feature.properties?.purok_name,
        cases: Number(feature.properties?.cases || 0),
      }))
      .sort((first, second) => `${first.barangay} ${first.purokName}`.localeCompare(`${second.barangay} ${second.purokName}`))
  }, [diseaseGeoJson, selectedBarangay])

  const hotspotPoints = useMemo(() => {
    return (geoJson?.features || [])
      .map((feature) => {
        const center = getFeatureCenter(feature)
        const properties = feature.properties || {}

        if (!center) return null

        return {
          center,
          barangay: properties.barangay || 'Barangay not set',
          purokName: properties.purok_name || 'Purok not set',
          cases: Number(properties.cases || 0),
        }
      })
      .filter(Boolean)
  }, [geoJson])

  useEffect(() => {
    let isMounted = true

    const loadInitialData = async () => {
      try {
        const [backendDiseases, fullMap] = await Promise.all([
          fetchDiseases(),
          fetchPurokDiseaseMap(),
        ])
        if (isMounted) {
          setDiseases(backendDiseases)
          setBaseGeoJson(fullMap)
        }
      } catch (error) {
        if (isMounted) {
          setErrorMessage(getMapErrorMessage(error, 'Unable to load disease list or Lucena map boundaries from the backend.'))
        }
      }
    }

    loadInitialData()

    return () => {
      isMounted = false
    }
  }, [])

  useEffect(() => {
    let isMounted = true

    const loadMapData = async () => {
      if (dateRangeError) {
        setGeoJson(null)
        setErrorMessage('')
        setIsLoading(false)
        return
      }
      try {
        setIsLoading(true)
        // Never label the previous disease's heatmap as the newly selected one.
        setGeoJson(null)
        const backendGeoJson = await fetchPurokDiseaseMap({
          diseaseId: selectedDiseaseId,
          startDate,
          endDate,
        })
        if (isMounted) {
          setGeoJson(backendGeoJson)
          setErrorMessage('')
        }
      } catch (error) {
        if (isMounted) {
          setErrorMessage(getMapErrorMessage(error, 'Unable to load GIS disease map data from the backend.'))
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    loadMapData()

    return () => {
      isMounted = false
    }
  }, [selectedDiseaseId, startDate, endDate, dateRangeError])


  return (
    <>
      <div className="cho-page-heading">
        <div>
          <span>Monitoring</span>
          <h1>{scopedBarangay || barangayScoped ? 'Barangay Health Map' : 'Health Map'}</h1>
          <p>
            {scopedBarangay
              ? `GIS disease monitoring by purok in ${scopedBarangay}.`
              : 'GIS disease monitoring by purok across Lucena City.'}
          </p>
        </div>
      </div>

      <section className="cho-health-map-page">
        <MapFilterPanel>
          <label>
            <span>Disease</span>
            <select value={selectedDiseaseId} onChange={(event) => setSelectedDiseaseId(event.target.value)}>
              <option value="">All Diseases</option>
              {diseases.map((disease) => (
                <option value={disease.id} key={disease.id}>
                  {disease.disease_name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>From month</span>
            <input type="month" value={startMonth} max={today.slice(0, 7)} onChange={(event) => setStartMonth(event.target.value)} aria-label="Starting month for disease reports" />
          </label>
          <label>
            <span>Through month</span>
            <input type="month" value={endMonth} max={today.slice(0, 7)} onChange={(event) => setEndMonth(event.target.value)} aria-label="Ending month for disease reports" />
          </label>
          {dateRangeError
            ? <p className="health-map-date-error" role="alert">{dateRangeError}</p>
            : <p className="health-map-date-hint">Leave both blank to include all recorded dates.</p>}
          <label>
            <span>Case Concentration Level</span>
            <select value={selectedLevel} onChange={(event) => setSelectedLevel(event.target.value)}>
              <option value="">All Levels</option>
              {['No cases', 'Low', 'Moderate', 'Elevated', 'High', 'Highest'].map((level) => <option key={level}>{level}</option>)}
            </select>
          </label>
          {!barangayScoped && (
            <label>
              <span>Barangay</span>
              <select value={selectedBarangay} onChange={(event) => { setSelectedBarangay(event.target.value); setSelectedPurokFid('') }}>
                <option value="">All Barangays</option>
                {barangays.map((barangay) => <option value={barangay} key={barangay}>{barangay} — {(barangayCases[barangay] || 0).toLocaleString()} cases</option>)}
              </select>
            </label>
          )}
          <label>
            <span>Purok</span>
            <select value={selectedPurokFid} onChange={(event) => setSelectedPurokFid(event.target.value)}>
              <option value="">All Puroks</option>
              {puroks.map((purok) => <option value={purok.fid} key={purok.fid}>{purok.purokName} — {purok.cases.toLocaleString()} cases</option>)}
            </select>
          </label>
          <div className="health-filter-reset-wrap">
            <button className="health-filter-reset" type="button" onClick={() => {
              setResetVersion((version) => version + 1)
              setSelectedDiseaseId('')
              setSelectedLevel('')
              setSelectedBarangay(scopedBarangay || '')
              setSelectedPurokFid('')
              setStartMonth('')
              setEndMonth('')
            }}>Reset Filters</button>
          </div>
          <section className="health-filter-level-guide" aria-label="Case concentration color explanation">
            <h3>Case Concentration Legend</h3>
            {[
              ['#0000ff', 'Low', 'Lower relative concentration'],
              ['#00bcd4', 'Moderate', 'Moderate relative concentration'],
              ['#32cd32', 'Elevated', 'Elevated relative concentration'],
              ['#e6ba00', 'High', 'High relative concentration'],
              ['#ef2222', 'Highest', 'Highest relative concentration'],
            ].map(([color, level, explanation]) => (
              <div className="health-filter-level-row" key={level}>
                <i style={{ backgroundColor: color }} aria-hidden="true" />
                <div><strong>{level}</strong><p>{explanation}</p></div>
              </div>
            ))}
            <details className="health-filter-about-details"><summary className="health-filter-about"><Info size={15} />About the heatmap</summary><p className="health-filter-level-note">Heatmap colors blend with nearby cases and change with zoom. The level filter compares purok totals with the largest total for the selected disease. These indicate relative concentration, not clinical risk.</p></details>
          </section>
        </MapFilterPanel>

        <article className="cho-health-map-card">
          <header>
            <div>
              <span>{selectedDiseaseName}</span>
              <h2>{scopedBarangay ? `${scopedBarangay} Purok Disease Monitoring` : 'Lucena City Purok Level Disease Monitoring'}</h2>
            </div>
            {isLoading ? <Loader2 className="cho-map-spin" size={18} /> : <MapPin size={18} />}
          </header>

          {errorMessage && (
            <div className="patient-alert">
              <AlertTriangle size={16} />
              {errorMessage}
            </div>
          )}

          {(diseaseGeoJson?.data_notice || baseGeoJson?.data_notice) && <p style={{ margin: '12px 16px', color: '#52677a' }} role="status">{diseaseGeoJson?.data_notice || baseGeoJson.data_notice}</p>}
          <p style={{ margin: '12px 16px', fontSize: 11, color: '#62778a' }}>Recorded cases by purok center. Blue to red indicates increasing relative concentration; black dots mark puroks with cases. Period: {startMonth || endMonth ? `${startMonth ? monthLabel(startMonth) : 'All dates'} – ${endMonth ? monthLabel(endMonth) : 'Latest records'}` : 'All recorded dates'}.</p>

          <div className="cho-leaflet-map">
            <MapContainer
              center={LUCENA_CENTER}
              zoom={12}
              minZoom={12}
              maxBounds={lucenaBounds || undefined}
              maxBoundsViscosity={1}
              scrollWheelZoom
              className="cho-leaflet-container"
            >
              <TileLayer
                className="health-map-base-tile"
                attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
                url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
                noWrap
              />
              {lucenaBounds && <LockLucenaBounds bounds={lucenaBounds} />}
              <FocusSelectedBarangay barangay={selectedBarangay} boundaries={baseGeoJson} resetVersion={resetVersion} />
              {hotspotPoints.length > 0 && <HealthHotspotLayer points={hotspotPoints} diseaseName={selectedDiseaseName} radius={HOTSPOT_RADIUS} opacity={0.82} />}
              {hotspotPoints.filter((point) => Number.isFinite(point.cases) && point.cases > 0).map((point, index) => <CircleMarker key={`${point.barangay}-${point.purokName}-${index}`} center={point.center} radius={2.5} pane="markerPane" pathOptions={{ color: '#111', fillColor: '#111', fillOpacity: 1, opacity: 1, weight: 0 }}><Popup><strong>{point.barangay} — {point.purokName}</strong><br />{selectedDiseaseName}<br />Recorded cases: {point.cases}<br />Purok center; not an individual patient location.</Popup></CircleMarker>)}
              {geoJson && <FitGeoJsonBounds geoJson={geoJson} focusCases />}
            </MapContainer>
          </div>
        </article>
      </section>
    </>
  )
}

export default CHOHealthMap
