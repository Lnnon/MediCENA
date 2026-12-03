import { useEffect, useRef, useState } from 'react'
import './ClinicalWorkflow.css'

const fields = [
  { key: 'blood_pressure', label: 'Blood pressure', unit: 'mmHg', placeholder: '120/80', maxLength: 7, pattern: '[0-9]{2,3}/[0-9]{2,3}', inputMode: 'text', hint: 'Enter systolic/diastolic pressure, for example 120/80.' },
  { key: 'temperature', label: 'Temperature', unit: '°C', placeholder: '36.8', maxLength: 5, pattern: '[0-9]{1,2}([.][0-9]{1,2})?', inputMode: 'decimal', hint: 'Enter temperature in °C, with up to two decimal places.' },
  { key: 'oxygen_saturation', label: 'Oxygen saturation', unit: '%', placeholder: '98', maxLength: 3, pattern: '[0-9]{1,3}', inputMode: 'numeric', maxValue: 100, hint: 'Enter a whole percentage from 0 to 100.' },
  { key: 'cardiac_rate', label: 'Heart rate', unit: 'bpm', placeholder: '72', maxLength: 3, pattern: '[0-9]{1,3}', inputMode: 'numeric', hint: 'Enter heart beats per minute as a whole number.' },
  { key: 'respiration_rate', label: 'Respiratory rate', unit: 'breaths/min', placeholder: '16', maxLength: 3, pattern: '[0-9]{1,3}', inputMode: 'numeric', hint: 'Enter breaths per minute as a whole number.' },
  { key: 'weight', label: 'Weight', unit: 'kg', placeholder: '65', maxLength: 6, pattern: '[0-9]{1,3}([.][0-9]{1,2})?', inputMode: 'decimal', hint: 'Enter weight in kg, with up to two decimal places.' },
  { key: 'height', label: 'Height', unit: 'cm', placeholder: '170', maxLength: 3, pattern: '[0-9]{1,3}', inputMode: 'numeric', hint: 'Enter height in whole centimeters.' },
]

const wholeNumberEdit = /^[0-9]*$/
const decimalEdit = /^[0-9]*(?:\.[0-9]*)?$/
const bloodPressureEdit = /^[0-9]*(?:\/[0-9]*)?$/

function AutomaticRecordedDateTimeInput({ name }) {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <>
    <input type="text" readOnly value={now.toLocaleString('en-PH', {
      timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'medium',
    })} />
    <input type="hidden" name={name} value={now.toISOString()} />
    <small>Philippine time · Recorded automatically when submitted.</small>
  </>
}

export function RecordedDateTimeInput({ name, automatic = false }) {
  const [defaultTime] = useState(() => {
    const now = new Date()
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
  })
  if (automatic) return <AutomaticRecordedDateTimeInput name={name} />
  return <input type="datetime-local" name={name} required defaultValue={defaultTime} />
}

export function VitalSignInputs({ required = false }) {
  const group = useRef(null)
  const acceptedValues = useRef({})

  useEffect(() => {
    const inputs = group.current
    const form = inputs.closest('form')
    const reset = () => {
      acceptedValues.current = {}
      inputs.querySelectorAll('input').forEach((input) => input.setCustomValidity(''))
    }
    form?.addEventListener('reset', reset)
    return () => form?.removeEventListener('reset', reset)
  }, [])

  return <div ref={group} className="clinical-vital-inputs">{fields.map((field) => <label key={field.key}>
    <span>{field.label} ({field.unit}){required ? ' *' : ''}</span>
    <input
      name={field.key}
      required={required}
      type="text"
      inputMode={field.inputMode}
      maxLength={field.maxLength}
      pattern={field.pattern}
      placeholder={field.placeholder}
      title={field.hint}
      onInput={(event) => {
        const input = event.currentTarget
        const editPattern = field.key === 'blood_pressure' ? bloodPressureEdit
          : field.inputMode === 'decimal' ? decimalEdit : wholeNumberEdit
        if (editPattern.test(input.value)) {
          acceptedValues.current[field.key] = input.value
        } else {
          input.value = acceptedValues.current[field.key] ?? ''
        }
        const overMaximum = field.maxValue != null && input.value !== '' && Number(input.value) > field.maxValue
        input.setCustomValidity(overMaximum ? `Enter a value from 0 to ${field.maxValue}.` : '')
      }}
    />
  </label>)}</div>
}

export default function VitalSignHistory({ referral, source }) {
  const available = referral.vitalSignHistory || []
  const matching = source ? available.filter((record) => record.source === source) : available
  const history = matching.length || source === 'opd' || referral.isWalkIn ? matching : [{
    id: 'original', source: 'bhc', is_legacy: true, recorded_at: referral.date || referral.time,
    recorded_by_name: referral.referredBy, blood_pressure: referral.bp, temperature: referral.temperature,
    oxygen_saturation: referral.o2sat, cardiac_rate: referral.cardiacRate,
    respiration_rate: referral.respirationRate, weight: referral.weight, height: referral.height,
  }]
  if (!history.length) return null
  const label = source || referral.isWalkIn ? `${(source || 'opd').toUpperCase()} vital sign history` : 'BHC and OPD vital sign history'
  return <section className="clinical-vital-history" aria-label={label}>
    {history.map((record, index) => <article key={record.id} className={`clinical-vital-record ${record.source}`}>
      <header><strong>{source === 'bhc' ? 'Recorded Vital Signs in BHC' : `${record.source.toUpperCase()} vital signs`} {history.length > 1 || !source ? index === history.length - 1 ? '· Latest' : '· Previous' : ''}</strong></header>
      <p><b>Recorded:</b> {record.recorded_at ? new Date(record.recorded_at).toLocaleString('en-PH', { timeZone: 'Asia/Manila' }) : 'Not recorded'}<br /><b>Recorded / prepared by:</b> {record.recorded_by_name || 'Not recorded'}</p>
      {record.is_legacy && <small>Historical record: date is the original referral creation time.</small>}
      <dl>{fields.map(({ key, label, unit }) => <div key={key}><dt>{label}</dt><dd>{record[key] && record[key] !== 'Not set' ? `${record[key]} ${unit}` : 'Not recorded'}</dd></div>)}</dl>
    </article>)}
  </section>
}
