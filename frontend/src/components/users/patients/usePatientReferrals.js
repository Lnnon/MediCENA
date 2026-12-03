import { useCallback, useEffect, useState } from 'react'
import { fetchReferrals } from '../../../services/referrals'
import { sortPatientReferrals } from '../../../services/patientReferrals'
import pollWhileVisible from '../shared/pollWhileVisible'

export default function usePatientReferrals() {
  const [records, setRecords] = useState({ referrals: [], isLoading: true, errorMessage: '' })
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  useEffect(() => {
    let active = true
    const stop = pollWhileVisible(async () => {
      try {
        const referrals = sortPatientReferrals(await fetchReferrals())
        if (active) setRecords({ referrals, isLoading: false, errorMessage: '' })
      } catch {
        if (active) setRecords((current) => ({ ...current, isLoading: false, errorMessage: 'Unable to refresh your referral records. Please try again.' }))
      }
    }, 5000)
    return () => { active = false; stop() }
  }, [attempt])

  return { ...records, retry }
}
