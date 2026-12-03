import StatusBadge from '../shared/StatusBadge'
import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, Boxes, ClipboardList, PackageCheck, Pill, Truck, UserRound } from 'lucide-react'
import { fetchMedicineInventory, fetchMedicineRequestsForCho, fetchPatientMedicineDistributions } from '../../../services/medicines'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import MedicineCardList, { MedicineCardIdentity as CardIdentity, MedicineCardText as CardText } from '../shared/MedicineCardList'

const date = (value) => value ? new Date(value).toLocaleDateString('en-PH') : '—'
const isExpired = (value) => value && value < new Date().toLocaleDateString('en-CA')

function StockCondition({ item }) {
  const expired = isExpired(item.expiry)
  let label = 'Available'
  if (expired) label = 'Expired'
  else if (item.stocks === 0) label = 'Out of stock'
  else if (item.stocks <= 10) label = 'Low stock'

  return <StatusBadge status={label} />
}

const medicineViews = {
  inventory: {
    title: 'Stock Monitoring',
    description: 'Monitor citywide medicine availability, low stock, and expiry.',
    statusOptions: [['low', 'Low stock (10 or fewer)'], ['expired', 'Expired']],
    columns: [
      { label: 'Medicine', render: (item) => <CardIdentity icon={Pill} value={item.name} detail={`${item.type} · ${item.dosage}`} /> },
      { label: 'Facility', render: (item) => <CardText value={item.facility} /> },
      { label: 'Available Stock', render: (item) => <CardText value={item.stocks} /> },
      { label: 'Expiry', render: (item) => <CardText value={date(item.expiry)} /> },
      { label: 'Stock Condition', render: (item) => <StockCondition item={item} /> },
    ],
  },
  requests: {
    title: 'Request & Delivery Monitoring',
    description: 'Monitor pharmacy processing, dispatches, and BHC receipt confirmations.',
    statusOptions: [
      ['requested', 'Awaiting pharmacy review'],
      ['approved', 'Approved'],
      ['dispatched', 'Awaiting BHC receipt'],
      ['released', 'Received by BHC'],
      ['declined', 'Declined'],
    ],
    columns: [
      { label: 'Request / Medicine', render: (item) => <CardIdentity icon={ClipboardList} value={item.id} detail={item.medicine} /> },
      { label: 'Receiving BHC', render: (item) => <CardText value={item.bhc} /> },
      { label: 'Quantity', render: (item) => <CardText value={item.quantity} /> },
      { label: 'Requested By', render: (item) => <CardText value={item.requestedBy} /> },
      { label: 'Status', render: (item) => <StatusBadge status={item.rawStatus}>{item.status}</StatusBadge> },
      { label: 'Dispatched By / Date', render: (item) => <CardText value={item.dispatchedBy || '—'} detail={date(item.dispatchedAt)} /> },
      { label: 'Received By / Date', render: (item) => <CardText value={item.receivedBy || '—'} detail={date(item.receivedAt)} /> },
    ],
  },
  distributions: {
    title: 'Patient Distributions',
    description: 'Monitor medicines released to patients by their Barangay Health Centers.',
    columns: [
      { label: 'Patient', render: (item) => <CardIdentity icon={UserRound} value={item.patientName} /> },
      { label: 'Medicine', render: (item) => <CardText value={item.medicineName} /> },
      { label: 'Quantity', render: (item) => <CardText value={item.quantity} /> },
      { label: 'Releasing BHC', render: (item) => <CardText value={item.facility} /> },
      { label: 'Released By', render: (item) => <CardText value={item.distributedBy} /> },
      { label: 'Date', render: (item) => <CardText value={date(item.distributedAt)} /> },
    ],
  },
}

function CHOMedicineMonitoring({ initialView: view = 'inventory' }) {
  const { title, description, columns, statusOptions } = medicineViews[view]
  const [data, setData] = useState({ inventory: [], requests: [], distributions: [] })
  const [search, setSearch] = useState('')
  const [status, setStatus] = useState('')
  const [facility, setFacility] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const register = useRef(null)
  const scrollToStart = () => register.current?.scrollTo(0, 0)

  useEffect(() => {
    let active = true
    const load = async () => {
      try {
        const [inventory, requests, distributions] = await Promise.all([
          fetchMedicineInventory(true), fetchMedicineRequestsForCho(), fetchPatientMedicineDistributions(),
        ])
        if (active) {
          setData({ inventory, requests, distributions })
          setError('')
        }
      } catch {
        if (active) setError('Unable to refresh medicine monitoring. Please reload or wait for the next update.')
      } finally {
        if (active) setLoading(false)
      }
    }
    load()
    const timer = window.setInterval(load, 15000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])

  const getFacility = (item) => view === 'requests' ? item.bhc : item.facility
  const facilities = [...new Set(data[view].map(getFacility))].sort()
  const keyword = search.toLowerCase()
  const matchesSearch = (values) => values.some((value) => String(value || '').toLowerCase().includes(keyword))
  const rows = data[view].filter((item) => {
    if (facility && getFacility(item) !== facility) return false

    if (view === 'inventory') {
      const matchesStatus = !status || (status === 'low' && item.stocks <= 10) || (status === 'expired' && isExpired(item.expiry))
      return matchesStatus && matchesSearch([item.name, item.type, item.dosage, item.facility])
    }
    if (view === 'requests') {
      return (!status || item.rawStatus === status) && matchesSearch([item.id, item.medicine, item.bhc, item.requestedBy])
    }
    return matchesSearch([item.patientName, item.medicineName, item.facility, item.distributedBy])
  })
  const stats = [
    ['Inventory Items', data.inventory.length, Boxes],
    ['Low Stock Items', data.inventory.filter((item) => item.stocks <= 10).length, AlertTriangle],
    ['Pending Pharmacy Review', data.requests.filter((item) => item.rawStatus === 'requested').length, ClipboardList],
    ['Awaiting BHC Receipt', data.requests.filter((item) => item.rawStatus === 'dispatched').length, Truck],
  ]

  return (
    <div className={`cho-referral-styled cho-medicine-styled cho-medicine-${view}`}>
      <div className="cho-page-heading">
        <div>
          <span>CHO Oversight · Pharmacy &amp; BHC</span>
          <h1>{title}</h1>
          <p>{description}</p>
        </div>
      </div>
      {error && <p className="patient-alert" role="alert">{error}</p>}
      <section className="cho-stats-grid cho-monitor-stats">
        {stats.map(([label, count, Icon]) => (
          <article className="cho-stat-card" key={label}>
            <div className="cho-stat-icon"><Icon size={24} /></div>
            <span>{label}</span>
            <strong>{loading ? '—' : count}</strong>
          </article>
        ))}
      </section>
      <BHCFilterToolbar
        placeholder="Search medicine, facility, request, or patient"
        searchLabel="Search medicine monitoring"
        value={search}
        onSearch={(value) => { setSearch(value); scrollToStart() }}
        active={Boolean(facility || status)}
      >
        <label>
          Facility
          <select aria-label="Filter facility" value={facility} onChange={(event) => { setFacility(event.target.value); scrollToStart() }}>
            <option value="">All facilities</option>
            {facilities.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>
        {statusOptions && (
          <label>
            Status
            <select aria-label="Filter stock or request status" value={status} onChange={(event) => { setStatus(event.target.value); scrollToStart() }}>
              <option value="">All statuses</option>
              {statusOptions.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
        )}
        <button type="button" onClick={() => { setFacility(''); setStatus(''); scrollToStart() }}>Reset Filters</button>
      </BHCFilterToolbar>
      <MedicineCardList title={title} columns={columns} rows={rows} listRef={register} loading={loading}>
        {loading && <p role="status">Loading medicine monitoring…</p>}
        {!loading && !rows.length && <p role="status">No records match your filters.</p>}
        <p className="cho-monitor-note"><PackageCheck size={16} aria-hidden="true" />Pharmacists process supply requests and dispatch stock. BHC staff confirm receipt and record patient releases.</p>
      </MedicineCardList>
    </div>
  )
}

export default CHOMedicineMonitoring
