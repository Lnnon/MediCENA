import { useEffect, useId, useRef, useState } from 'react'
import { Maximize2, Minus, Plus, X } from 'lucide-react'
import { displayNumber } from './analyticsDisplay'
import './ForecastChart.css'

const monthLabel = (value, full = false) => new Date(`${value.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-PH', { month: full ? 'long' : 'short', year: full ? 'numeric' : '2-digit' })
const pointValue = (point) => point?.actual ?? point?.predicted

function ChartLegend({ reported, unit, hasForecast }) {
  return <figcaption className="forecast-legend">
    <span><i className="chart-line-reported" aria-hidden="true" />{reported || unit === 'Cases' ? 'Reported cases (actual)' : 'Recorded usage (actual)'}</span>
    {hasForecast && <span><i className="chart-line-forecast" aria-hidden="true" />Forecast (predicted)</span>}
    <span><b className="analytics-chart-gap" aria-hidden="true">×</b> Missing data (no report)</span>
  </figcaption>
}

function ChartPlot({ series, reported, unit, detailed = false, zoom = 1, showValues = false, activeIndex = -1, onSelect }) {
  const gradientId = useId()
  const scroll = useRef(null)
  const history = series.history || []
  const forecast = series.forecasts || []
  const points = [...history, ...forecast]
  const maximum = Math.max(1, ...points.map((item) => pointValue(item) ?? 0))
  const step = Math.max(1, Math.ceil(maximum / 4))
  const width = detailed ? 1040 * zoom : 752
  const bottom = detailed ? 270 : 184
  const top = detailed ? 32 : 24
  const left = detailed ? 68 : 58
  const right = detailed ? width - 35 : 719
  const x = (index) => left + index * (right - left) / Math.max(1, points.length - 1)
  const y = (value) => bottom - value / (4 * step) * (bottom - top)
  const segments = [[]]
  for (const [index, item] of history.entries()) {
    if (item.actual == null) {
      if (segments.at(-1).length) segments.push([])
    } else segments.at(-1).push([x(index), y(item.actual)])
  }
  const projected = forecast.map((item, index) => [x(history.length + index), y(item.predicted)])
  if (projected.length && history.at(-1)?.actual != null) projected.unshift([x(history.length - 1), y(history.at(-1).actual)])
  const boundary = history.length ? (x(history.length - 1) + x(history.length)) / 2 : left
  const labelInterval = detailed ? 1 : Math.ceil(points.length / 12)
  const pathPoints = (coordinates) => coordinates.map((pair) => pair.join(',')).join(' ')

  useEffect(() => {
    if (!detailed || activeIndex < 0) return
    const frame = window.requestAnimationFrame(() => {
      const container = scroll.current
      const point = container?.querySelector(`[data-chart-index="${activeIndex}"]`)
      if (!point) return
      const outer = container.getBoundingClientRect()
      const inner = point.getBoundingClientRect()
      if (inner.left < outer.left || inner.right > outer.right) container.scrollLeft += inner.left - outer.left - outer.width / 2
    })
    return () => window.cancelAnimationFrame(frame)
  }, [activeIndex, detailed, zoom])

  const activate = (index, event) => {
    onSelect?.(index)
    if (event?.type === 'keydown') scroll.current?.querySelector(`[data-chart-index="${index}"]`)?.focus()
  }
  return <div ref={scroll} className="analytics-chart-scroll" tabIndex={0} role="region" aria-label={detailed ? 'Detailed monthly chart; scroll horizontally to view more' : 'Monthly chart'}>
    <svg className={`analytics-series-chart${detailed ? ' aw-chart-detailed-svg' : ''}`} style={detailed ? { width: `${zoom * 100}%`, minWidth: `${960 * zoom}px` } : undefined} viewBox={`0 0 ${width} ${detailed ? 360 : 224}`} role={detailed ? 'group' : 'img'} aria-label={reported ? 'Monthly reported disease cases' : 'Monthly recorded observations and computed forecasts'}>
      <defs><linearGradient id={gradientId} x1="0" x2="0" y1="0" y2="1"><stop stopColor="#4498ed" stopOpacity=".24" /><stop offset="1" stopColor="#4498ed" stopOpacity=".045" /></linearGradient></defs>
      {!!forecast.length && <rect x={boundary} y={top} width={width - 24 - boundary} height={bottom - top} fill="#fff3e6" />}
      {[0, 1, 2, 3, 4].map((index) => <g key={index}><line x1={left - 8} x2={width - 24} y1={y(index * step)} y2={y(index * step)} className="analytics-chart-gridline" /><text x={left - 15} y={y(index * step) + 4} textAnchor="end">{displayNumber(index * step)}</text></g>)}
      <text x="13" y={detailed ? 148 : 103} textAnchor="middle" transform={`rotate(-90 13 ${detailed ? 148 : 103})`}>{reported ? 'Cases' : unit}</text>
      {segments.filter((coordinates) => coordinates.length > 1).map((coordinates, index) => <g key={index}><polygon points={pathPoints([[coordinates[0][0], bottom], ...coordinates, [coordinates.at(-1)[0], bottom]])} fill={`url(#${gradientId})`} /><polyline points={pathPoints(coordinates)} fill="none" stroke="#1679dc" strokeWidth="2.8" /></g>)}
      {!!forecast.length && <g><line x1={boundary} x2={boundary} y1={top} y2={bottom} stroke="#ce9058" strokeDasharray="4 4" /><polyline points={pathPoints(projected)} fill="none" stroke="#c2680c" strokeWidth="2.6" strokeDasharray="6 4" /></g>}
      {points.map((item, index) => {
        const value = pointValue(item)
        const isForecast = item.predicted != null
        const description = `${monthLabel(item.month, true)} · ${value == null ? 'Missing report' : displayNumber(value) + ' ' + (reported ? 'cases' : unit.toLowerCase()) + (isForecast ? ' predicted' : ' recorded')}`
        return <g key={item.month} data-chart-index={index} className={detailed ? 'aw-chart-point' : undefined} role={detailed ? 'button' : undefined} tabIndex={detailed ? activeIndex === index ? 0 : -1 : undefined} aria-label={detailed ? description : undefined} aria-pressed={detailed ? activeIndex === index : undefined}
          onClick={detailed ? () => activate(index) : undefined} onMouseEnter={detailed ? () => onSelect(index) : undefined} onFocus={detailed ? () => onSelect(index) : undefined}
          onKeyDown={detailed ? (event) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(event.key)) {
              event.preventDefault()
              const next = event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1 : Math.max(0, Math.min(points.length - 1, index + (event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0)))
              activate(next, event)
            }
          } : undefined}>
          <title>{description}</title>
          {detailed && <rect x={x(index) - Math.min(18, (right - left) / Math.max(1, points.length - 1) / 2)} y={top} width={Math.min(36, (right - left) / Math.max(1, points.length - 1))} height={bottom - top} fill="transparent" />}
          {detailed && activeIndex === index && <line x1={x(index)} x2={x(index)} y1={top} y2={bottom} stroke="#6f91ad" strokeDasharray="3 4" />}
          {value == null ? <text x={x(index)} y={bottom - 11} textAnchor="middle" className="analytics-chart-gap">×</text> : <circle cx={x(index)} cy={y(value)} r={detailed ? activeIndex === index ? 6 : 4 : 3.4} fill="#fff" stroke={isForecast ? '#c2680c' : '#1679dc'} strokeWidth="2.2" />}
          {(detailed ? showValues : reported) && value != null && <text className="analytics-chart-value" x={x(index)} y={y(value) - 11} textAnchor="middle">{displayNumber(value)}</text>}
          {(index % labelInterval === 0 || (index === points.length - 1 && index % labelInterval > 1)) && <text className={detailed ? 'aw-chart-month-label' : undefined} x={x(index)} y={bottom + 21} textAnchor={detailed ? 'end' : 'middle'} transform={detailed ? `rotate(-45 ${x(index)} ${bottom + 21})` : undefined}>{detailed ? new Date(`${item.month.slice(0, 7)}-01T00:00:00`).toLocaleDateString('en-PH', { month: 'short', year: 'numeric' }) : monthLabel(item.month)}</text>}
        </g>
      })}
    </svg>
  </div>
}

function ExpandedChart({ series, reported, unit, title, context, isTest, onClose }) {
  const dialog = useRef(null)
  const headingId = useId()
  const points = [...(series.history || []), ...(series.forecasts || [])]
  const [active, setActive] = useState(series.forecasts?.length ? series.history?.length || 0 : Math.max(0, points.length - 1))
  const [zoom, setZoom] = useState(1)
  const [values, setValues] = useState(false)
  const [breakdown, setBreakdown] = useState('all')
  const selected = points[Math.min(active, points.length - 1)]
  const value = pointValue(selected)
  const previous = pointValue(points[active - 1])
  const change = value != null && previous != null ? value - previous : null
  const kind = selected?.predicted != null ? 'Forecast (predicted)' : value == null ? 'Missing report' : 'Recorded (actual)'
  const unitLabel = reported ? 'cases' : unit.toLowerCase()

  useEffect(() => {
    const element = dialog.current
    const opener = document.activeElement
    const overflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    element.showModal()
    return () => {
      element.close()
      document.body.style.overflow = overflow
      if (opener?.isConnected) opener.focus()
    }
  }, [])

  return <dialog ref={dialog} className="mc-modal analytics-reference analytics-redesign aw-chart-dialog" aria-labelledby={headingId} onClose={(event) => { if (!event.currentTarget.open) onClose() }}>
    <header className="mc-modal-header aw-chart-dialog-header"><div>{isTest && <span className="aw-chart-test-label">TEST DATA</span>}<h2 id={headingId}>{title}</h2>{context && <p>{context}</p>}</div><button type="button" className="mc-modal-close aw-icon-button" aria-label="Close expanded graph" onClick={() => dialog.current.close()}><X size={18} /></button></header>
    <div className="mc-modal-body aw-chart-dialog-body">
      <div className="aw-chart-detail-toolbar"><p>Hover, click or use arrow keys on a point to inspect its month.</p><div className="aw-header-actions"><label className="aw-chart-value-toggle"><input type="checkbox" checked={values} onChange={(event) => setValues(event.target.checked)} />Show values</label><button type="button" className="mc-modal-button mc-modal-secondary mc-modal-icon-button aw-icon-button" aria-label="Zoom out graph" disabled={zoom <= 1} onClick={() => setZoom(Math.max(1, zoom - .5))}><Minus size={16} /></button><span className="aw-chart-zoom" aria-label="Graph zoom">{zoom * 100}%</span><button type="button" className="mc-modal-button mc-modal-secondary mc-modal-icon-button aw-icon-button" aria-label="Zoom in graph" disabled={zoom >= 3} onClick={() => setZoom(Math.min(3, zoom + .5))}><Plus size={16} /></button></div></div>
      <div className="aw-chart-point-summary" aria-live="polite"><div><span>Selected month</span><strong>{selected ? monthLabel(selected.month, true) : '—'}</strong></div><div><span>Data type</span><strong className={selected?.predicted != null ? 'aw-chart-predicted' : ''}>{kind}</strong></div><div><span>Value</span><strong>{value == null ? 'Unknown' : `${displayNumber(value)} ${unitLabel}`}</strong></div><div><span>Compared with previous month</span><strong>{change == null ? '—' : `${change > 0 ? '+' : ''}${displayNumber(change)} ${unitLabel}`}</strong></div></div>
      <figure className="analytics-chart"><ChartPlot series={series} reported={reported} unit={unit} detailed zoom={zoom} showValues={values} activeIndex={active} onSelect={setActive} /><ChartLegend reported={reported} unit={unit} hasForecast={Boolean(series.forecasts?.length)} /></figure>
      <div className="aw-chart-record-heading"><h3>Monthly values</h3><label>Show months<select value={breakdown} onChange={(event) => setBreakdown(event.target.value)}><option value="all">All months</option><option value="recorded">Historical months</option>{!!series.forecasts?.length && <option value="forecast">Forecast months</option>}</select></label></div>
      <div className="analytics-table-scroll aw-chart-months" tabIndex={0} role="region" aria-label="Detailed monthly values"><table className="aw-table"><thead><tr><th scope="col">Month</th><th scope="col">Recorded ({unitLabel})</th><th scope="col">Forecast ({unitLabel})</th><th scope="col">Data type</th></tr></thead><tbody>{points.map((item, index) => {
        if (breakdown === 'forecast' && item.predicted == null || breakdown === 'recorded' && item.predicted != null) return null
        return <tr key={item.month} className={index === active ? 'aw-chart-selected-row' : undefined}><td><button className="mc-modal-button mc-modal-secondary aw-link" type="button" onClick={() => setActive(index)}>{monthLabel(item.month, true)}</button></td><td>{item.actual != null ? displayNumber(item.actual) : item.predicted != null ? '—' : 'Not reported'}</td><td>{item.predicted != null ? displayNumber(item.predicted) : '—'}</td><td>{item.predicted != null ? 'Forecast' : item.actual == null ? 'Missing report' : 'Recorded'}</td></tr>
      })}</tbody></table></div>
      <p className="aw-chart-detail-note">Missing reports remain unknown; a recorded zero remains zero.{!!series.forecasts?.length && ' Forecast values are estimates.'}{isTest && ' All values shown belong to the selected synthetic test dataset.'}</p>
    </div>
    <footer className="mc-modal-actions aw-chart-dialog-footer"><button type="button" className="mc-modal-button mc-modal-secondary aw-button aw-button-primary" onClick={() => dialog.current.close()}>Close</button></footer>
  </dialog>
}

export default function ForecastChart({ series, reported = false, unit = 'Units', title = 'Monthly graph details', context = '', isTest = false }) {
  const [expanded, setExpanded] = useState(false)
  const hasPoints = Boolean(series.history?.length || series.forecasts?.length)
  return <><figure className="analytics-chart"><div className="aw-chart-toolbar"><button className="aw-button aw-button-small" type="button" disabled={!hasPoints} aria-haspopup="dialog" aria-expanded={expanded} onClick={() => setExpanded(true)}><Maximize2 size={14} aria-hidden="true" />Expand graph</button></div><ChartPlot series={series} reported={reported} unit={unit} /><ChartLegend reported={reported} unit={unit} hasForecast={Boolean(series.forecasts?.length)} /></figure>{expanded && <ExpandedChart series={series} reported={reported} unit={unit} title={title} context={context} isTest={isTest} onClose={() => setExpanded(false)} />}</>
}
