import test from 'node:test'
import assert from 'node:assert/strict'
import { isPastPatientReferral, patientReferralStage, patientReferralStep, patientReferralSteps, sortPatientReferrals } from '../src/services/patientReferrals.js'

test('referral progress follows actual OPD assignment and doctor acceptance', () => {
  const referral = { status: 'pending', assignedDoctor: 'Unassigned' }
  assert.equal(patientReferralStage(referral), 'Referred')
  assert.equal(patientReferralStage({ ...referral, status: 'seen' }), 'Seen')
  assert.equal(patientReferralStage({ ...referral, status: 'seen', assignedDoctorId: 12 }), 'Assigned')
  assert.equal(patientReferralStage({ ...referral, assignedDoctor: 'Dr. Sample' }), 'Assigned')
  assert.equal(patientReferralStage({ ...referral, status: 'accepted', assignedDoctorId: 12 }), 'Accepted')
  assert.equal(patientReferralStep({ ...referral, status: 'completed' }), patientReferralSteps.length - 1)
})

test('all terminal statuses leave the active list and enter history', () => {
  for (const status of ['completed', 'cancelled', 'canceled', 'rejected', 'declined', ' REJECTED ']) {
    assert.equal(isPastPatientReferral({ status }), true, status)
  }
  for (const status of ['pending', 'seen', 'accepted', 'assigned']) assert.equal(isPastPatientReferral({ status }), false)
  assert.equal(patientReferralStep({ status: 'cancelled' }), -1)
})

test('current referral uses the newest record regardless of API ordering without mutating history', () => {
  const records = [
    { id: 1, date: '2026-12-01T00:00:00Z', status: 'pending' },
    { id: 3, date: '2026-12-03T00:00:00Z', status: 'completed' },
    { id: 2, date: '2026-12-02T00:00:00Z', status: 'seen' },
    { id: 4, date: '', status: 'rejected' },
  ]
  const sorted = sortPatientReferrals(records)
  assert.deepEqual(sorted.map(({ id }) => id), [3, 2, 1, 4])
  assert.equal(sorted.find((record) => !isPastPatientReferral(record)).id, 2)
  assert.deepEqual(records.map(({ id }) => id), [1, 3, 2, 4])
})
