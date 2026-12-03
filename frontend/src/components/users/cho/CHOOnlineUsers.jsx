import StatusBadge from '../shared/StatusBadge'
import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ClipboardList, MapPin, Phone, Pill, Search, Stethoscope, UserCheck, Users, Wifi } from 'lucide-react'
import { fetchOnlineUsers } from '../../../services/users'
import CHOStaffCard from './CHOStaffCard'
import './CHOOnlineUsers.css'

const formatTime = (dateValue) => {
  if (!dateValue) return 'Not logged in'

  return new Intl.DateTimeFormat('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(dateValue))
}

function CHOOnlineUsers() {
  const [onlineData, setOnlineData] = useState({
    stats: {
      total_online: 0,
      doctors: 0,
      barangay_health_workers: 0,
      patients: 0,
    },
    staff: [],
    patients: [],
  })
  const [patientSearch, setPatientSearch] = useState('')
  const [staffSearch, setStaffSearch] = useState('')
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let isMounted = true
    let intervalId

    const loadOnlineUsers = async (showLoading = false) => {
      if (showLoading && isMounted) {
        setIsLoading(true)
      }

      try {
        const backendOnlineUsers = await fetchOnlineUsers()
        if (isMounted) {
          setOnlineData(backendOnlineUsers)
          setError('')
        }
      } catch {
        if (isMounted) {
          setError('Unable to load online users from the backend.')
        }
      } finally {
        if (isMounted) {
          setIsLoading(false)
        }
      }
    }

    loadOnlineUsers(true)
    intervalId = window.setInterval(() => loadOnlineUsers(false), 5000)

    return () => {
      isMounted = false
      window.clearInterval(intervalId)
    }
  }, [])

  const onlineStats = [
    { label: 'Total Online', value: onlineData.stats.total_online, icon: Users },
    { label: 'Doctors', value: onlineData.stats.doctors, icon: Stethoscope },
    { label: 'OPD Personnel', value: onlineData.stats.opd || 0, icon: ClipboardList },
    { label: 'Pharmacists', value: onlineData.stats.pharmacists || 0, icon: Pill },
    { label: 'Barangay Health Workers', value: onlineData.stats.barangay_health_workers, icon: MapPin },
    { label: 'Patients', value: onlineData.stats.patients, icon: UserCheck },
  ]

  const filteredPatients = useMemo(() => {
    const searchText = patientSearch.trim().toLowerCase()

    if (!searchText) return onlineData.patients

    return onlineData.patients.filter((patient) =>
      [patient.name, patient.barangay].some((value) => (value || '').toLowerCase().includes(searchText)),
    )
  }, [onlineData.patients, patientSearch])

  const filteredStaff = useMemo(() => {
    const searchText = staffSearch.trim().toLowerCase()
    return onlineData.staff.filter((staff) =>
      [staff.name, staff.role, staff.area, staff.contact].some((value) => (value || '').toLowerCase().includes(searchText)),
    )
  }, [onlineData.staff, staffSearch])

  return (
    <section className="cho-staff-page cho-online-workspace">
      <div className="cho-page-heading">
        <div>
          <span>Staff &amp; Users</span>
          <h1>Who’s Online?</h1>
          <p>Monitor active staff accounts and patients currently online.</p>
        </div>
        <p className="cho-online-refresh"><Wifi size={15} aria-hidden="true" />Updates every 5 seconds</p>
      </div>

      {error && <div className="patient-alert" role="alert"><AlertTriangle size={16} />{error}</div>}
      <section className="cho-online-metrics" aria-label="Online user summary" aria-busy={isLoading}>
        {onlineStats.map(({ label, value, icon: Icon }) => (
          <article key={label} className="cho-online-metric">
            <span className="cho-online-metric-icon"><Icon size={18} aria-hidden="true" /></span>
            <div><strong>{isLoading ? '—' : value}</strong><span>{label}</span></div>
          </article>
        ))}
      </section>

      <section className="cho-online-page">
        <section className="cho-online-main cho-online-staff-panel" aria-labelledby="cho-online-staff-title" aria-busy={isLoading}>
          <header className="cho-online-list-header">
            <div><h2 id="cho-online-staff-title">Online Staff <span>{filteredStaff.length}</span></h2></div>
            <label className="cho-online-search">
              <Search size={16} aria-hidden="true" />
              <input type="search" aria-label="Search online staff" placeholder="Search name, role, or assigned area..." value={staffSearch} onChange={(event) => setStaffSearch(event.target.value)} />
            </label>
          </header>

          {isLoading ? (
            <div className="patient-alert" role="status">
              Loading online users...
            </div>
          ) : (
            <div className="cho-staff-scroll" role="region" tabIndex={0} aria-label="Online staff">
              {filteredStaff.map((staff) => (
                <CHOStaffCard key={staff.id} title={staff.name} subtitle={staff.role}
                  fields={[['Contact', staff.contact], ['Assigned Area', staff.area], ['Last Seen', formatTime(staff.last_login)]]}>
                  <StatusBadge status={staff.status} />
                  {/\d/.test(staff.contact) && <a className="cho-staff-button" aria-label={`Call ${staff.name}`} href={'tel:' + staff.contact.replace(/[^\d+]/g, '')}><Phone size={14} /> Call</a>}
                </CHOStaffCard>
              ))}
              {!filteredStaff.length && !error && <div className="cho-online-empty" role="status">
                <Users size={26} aria-hidden="true" /><h3>{staffSearch ? 'No matching staff' : 'No staff online'}</h3>
                <p>{staffSearch ? 'Try another name, role, or assigned area.' : 'Active staff accounts will appear here.'}</p>
              </div>}
            </div>
          )}
        </section>

        <aside className="cho-online-patients" aria-labelledby="cho-online-patients-title" aria-busy={isLoading}>
          <header className="cho-online-list-header">
            <div>
              <h2 id="cho-online-patients-title">Online Patients <span>{filteredPatients.length}</span></h2>
            </div>
            <label className="cho-online-search">
              <Search size={16} aria-hidden="true" />
              <input
                type="search"
                aria-label="Search online patients"
                placeholder="Search name or barangay..."
                value={patientSearch}
                onChange={(event) => setPatientSearch(event.target.value)}
              />
            </label>
          </header>

          <div className="cho-staff-scroll" role="region" tabIndex={0} aria-label="Online patients">
            {isLoading && <p className="cho-staff-empty" role="status">Loading online patients...</p>}
            {filteredPatients.map((patient) => (
              <CHOStaffCard key={patient.id} title={patient.name} subtitle={patient.barangay}
                icon={UserCheck} fields={[]} />
            ))}
            {!isLoading && !filteredPatients.length && !error && <div className="cho-online-empty" role="status">
              <UserCheck size={26} aria-hidden="true" /><h3>{patientSearch ? 'No matching patients' : 'No patients online'}</h3>
              <p>{patientSearch ? 'Try another name or barangay.' : 'Active patient accounts will appear here.'}</p>
            </div>}
          </div>
        </aside>
      </section>
    </section>
  )
}

export default CHOOnlineUsers
