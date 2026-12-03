import { useSuccessToast } from '../shared/appToast'
import StatusBadge from '../shared/StatusBadge'
import { useEffect, useMemo, useRef, useState } from 'react'
import { ShieldCheck, Users } from 'lucide-react'
import { fetchLucenaBarangays, fetchStaffUsers, setStaffActive } from '../../../services/users'
import BHCFilterToolbar from '../bhc/BHCFilterToolbar'
import CHOStaffCard from './CHOStaffCard'
import CHOVerifyAccounts from './CHOVerifyAccounts'
import './CHOManageUsers.css'

const staffTypes = ['CHO Administrator', 'OPD Personnel', 'Pharmacist', 'Doctor', 'Barangay Health Worker']

const userTabs = [
  { id: 'users', label: 'Manage Users', icon: Users },
  { id: 'verify', label: 'Verify Accounts', icon: ShieldCheck },
]

function CHOManageUsers() {
  const showSuccessToast = useSuccessToast()
  const [tab, setTab] = useState('users')
  const [verifiedUsername, setVerifiedUsername] = useState('')
  const tabList = useRef(null)

  useEffect(() => {
    if (verifiedUsername) tabList.current.querySelector('#cho-users-tab')?.focus()
  }, [verifiedUsername])

  function handleTabKey(event, index) {
    const nextIndex = {
      ArrowLeft: (index + userTabs.length - 1) % userTabs.length,
      ArrowRight: (index + 1) % userTabs.length,
      Home: 0,
      End: userTabs.length - 1,
    }[event.key]
    if (nextIndex === undefined) return
    event.preventDefault()
    setTab(userTabs[nextIndex].id)
    tabList.current.querySelectorAll('[role="tab"]')[nextIndex].focus()
  }

  return (
    <section className="cho-staff-page cho-users-workspace">
      <div className="cho-page-heading">
        <div>
          <span>Staff &amp; Users</span>
          <h1>Manage Users</h1>
          <p>Manage staff accounts and review new applications.</p>
        </div>
      </div>
      <div className="cho-staff-tabs" ref={tabList} role="tablist" aria-label="Manage Users sections">
        {userTabs.map(({ id, label, icon: Icon }, index) => (
          <button key={id} id={`cho-${id}-tab`} role="tab" type="button" aria-selected={tab === id}
            aria-controls={`cho-${id}-panel`} tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            onKeyDown={(event) => handleTabKey(event, index)}>
            <Icon size={16} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      <div className="cho-staff-tab-panel" id="cho-users-panel" role="tabpanel" aria-labelledby="cho-users-tab" hidden={tab !== 'users'}>
        {tab === 'users' && <StaffUserList verifiedUsername={verifiedUsername} />}
      </div>
      <div className="cho-staff-tab-panel" id="cho-verify-panel" role="tabpanel" aria-labelledby="cho-verify-tab" hidden={tab !== 'verify'}>
        {tab === 'verify' && <CHOVerifyAccounts onVerified={(username) => {
          setVerifiedUsername(username)
          showSuccessToast(`${username} was verified and can now sign in.`)
          setTab('users')
        }} />}
      </div>
    </section>
  )
}

function StaffUserList({ verifiedUsername }) {
  const [users, setUsers] = useState([])
  const [barangays, setBarangays] = useState([])
  const [search, setSearch] = useState(verifiedUsername)
  const [departmentFilter, setDepartmentFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [barangayFilter, setBarangayFilter] = useState('')
  const [isLoadingUsers, setIsLoadingUsers] = useState(true)
  const [userError, setUserError] = useState('')
  const [updatingUsers, setUpdatingUsers] = useState([])

  useEffect(() => {
    let isMounted = true

    const loadUsers = async () => {
      try {
        const [backendUsers, lucenaBarangays] = await Promise.all([
          fetchStaffUsers(),
          fetchLucenaBarangays(),
        ])

        if (isMounted) {
          setUsers(backendUsers)
          setBarangays(lucenaBarangays)
          setUserError('')
        }
      } catch {
        if (isMounted) {
          setUserError('Unable to load users from the backend.')
        }
      } finally {
        if (isMounted) {
          setIsLoadingUsers(false)
        }
      }
    }

    loadUsers()

    return () => {
      isMounted = false
    }
  }, [])

  const filteredUsers = useMemo(() => {
    const searchText = search.trim().toLowerCase()

    return users.filter((user) => {
      const matchesSearch =
        !searchText ||
        [
          user.name,
          user.email,
          user.department,
          user.contact,
          user.username,
          user.specialty,
          user.barangayDesignation,
        ].some((value) => value.toLowerCase().includes(searchText))

      const matchesDepartment = !departmentFilter || user.department === departmentFilter
      const matchesStatus = !statusFilter || user.status === statusFilter
      const matchesBarangay =
        !barangayFilter ||
        user.barangayDesignation === barangayFilter

      return matchesSearch && matchesDepartment && matchesStatus && matchesBarangay
    })
  }, [barangayFilter, departmentFilter, search, statusFilter, users])

  const resetFilters = () => {
    setSearch('')
    setDepartmentFilter('')
    setStatusFilter('')
    setBarangayFilter('')
  }

  const changeAccountAccess = async (user) => {
    if (updatingUsers.includes(user.id)) return
    setUpdatingUsers((current) => [...current, user.id])
    try {
      const updated = await setStaffActive(user.id, user.status !== 'Active')
      setUsers((current) => current.map((item) => item.id === updated.id ? updated : item))
      setUserError('')
    } catch {
      setUserError('Unable to change account access. You cannot deactivate your own account here.')
    } finally {
      setUpdatingUsers((current) => current.filter((id) => id !== user.id))
    }
  }

  return (
    <>
      <BHCFilterToolbar
        placeholder="Search by name, email, username, or role..."
        searchLabel="Search staff users"
        value={search}
        onSearch={setSearch}
        active={Boolean(departmentFilter || statusFilter || barangayFilter)}
        actions={<button className="cho-users-reset" type="button" onClick={resetFilters}>View All</button>}
      >
            <label>
              <span>Department</span>
              <select value={departmentFilter} onChange={(event) => {
                setDepartmentFilter(event.target.value)
                setBarangayFilter('')
              }}>
                <option value="">All Departments</option>
                {staffTypes.map((type) => <option key={type}>{type}</option>)}
              </select>
            </label>
            <label>
              <span>Status</span>
              <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="">All Status</option>
                <option>Active</option>
                <option>Inactive</option>
              </select>
            </label>
            <label>
              <span>Barangay</span>
              <select
                value={barangayFilter}
                onChange={(event) => setBarangayFilter(event.target.value)}
                disabled={departmentFilter !== '' && departmentFilter !== 'Barangay Health Worker'}
              >
                <option value="">All Barangays</option>
                {barangays.map((barangay) => (
                  <option key={barangay}>{barangay}</option>
                ))}
              </select>
            </label>
      </BHCFilterToolbar>
      <section className="cho-manage-users-panel cho-staff-panel" aria-labelledby="cho-staff-list-title" aria-busy={isLoadingUsers}>
        <header className="cho-users-list-heading">
          <h2 id="cho-staff-list-title">Staff Accounts <span>{filteredUsers.length}</span></h2>
          <p role="status">{isLoadingUsers ? 'Loading accounts…' : `Showing ${filteredUsers.length} of ${users.length} accounts`}</p>
        </header>

        {isLoadingUsers ? (
          <div className="patient-alert" role="status">
            Loading users...
          </div>
        ) : (
          <div className="cho-staff-scroll" role="region" tabIndex={0} aria-label="Staff users">
            {filteredUsers.map((user) => (
              <CHOStaffCard key={user.id} title={user.name} subtitle={user.department} fields={[
                ['Email', user.email || 'No email'], ['Contact', user.contact], ['Username', user.username],
                ['Last Login', user.lastLogin],
              ]}>
                <StatusBadge status={user.status} />
                <button className="cho-staff-button" type="button" disabled={updatingUsers.includes(user.id)}
                  aria-label={`${user.status === 'Active' ? 'Deactivate' : 'Activate'} ${user.name}`}
                  onClick={() => changeAccountAccess(user)}>
                  {updatingUsers.includes(user.id) ? 'Saving…' : user.status === 'Active' ? 'Deactivate' : 'Activate'}
                </button>
              </CHOStaffCard>
            ))}
            {!filteredUsers.length && !userError && <div className="cho-users-empty" role="status">
              <Users size={28} aria-hidden="true" />
              <h3>{users.length ? 'No matching accounts' : 'No staff accounts yet'}</h3>
              <p>{users.length ? 'Try another search or clear your filters.' : 'Review pending staff applications in Verify Accounts.'}</p>
              {users.length > 0 && <button className="cho-staff-button" type="button" onClick={resetFilters}>Clear Filters</button>}
            </div>}
          </div>
        )}
        {userError && <p className="patient-alert" role="alert">{userError}</p>}
      </section>
    </>
  )
}

export default CHOManageUsers
