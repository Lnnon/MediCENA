import assert from 'node:assert/strict'
import test from 'node:test'
import { getApiErrorMessage } from '../src/services/apiErrors.js'

const fallback = 'Unable to sign in.'
const unavailable = 'Sign-in is temporarily unavailable.'
const message = (status, data) => getApiErrorMessage({ response: { status, data } }, fallback, unavailable)

test('verification delivery failures explain email and SMS problems', () => {
  for (const detail of ['Email delivery is not configured. Contact CHO support.', 'SMS delivery could not be confirmed. Please retry later or choose email.']) {
    assert.equal(message(503, { code: 'verification_delivery_failed', detail }), detail)
  }
})

test('unclassified server errors never expose internal details', () => {
  for (const status of [500, 502, 503, 504]) {
    assert.equal(message(status, { detail: 'Database connection failed: private connection details' }), unavailable)
    assert.equal(message(status, '<html>Proxy failure</html>'), unavailable)
  }
  assert.equal(message(503, { code: 'unknown_error', detail: 'Private error' }), unavailable)
  assert.equal(message(500, { code: 'verification_delivery_failed', detail: 'Unexpected failure' }), unavailable)
})

test('missing, blank, or malformed delivery messages use the unavailable fallback', () => {
  assert.equal(getApiErrorMessage(new Error('Network error'), fallback, unavailable), unavailable)
  for (const detail of [undefined, '', '  ', { message: 'Unexpected object' }]) {
    assert.equal(message(503, { code: 'verification_delivery_failed', detail }), unavailable)
  }
})

test('credential and validation messages remain visible', () => {
  assert.equal(message(400, { non_field_errors: ['Invalid username or password.'] }), 'Invalid username or password.')
  assert.equal(message(429, { detail: 'Please wait before requesting another verification code.' }), 'Please wait before requesting another verification code.')
  assert.equal(message(400, '<html>Invalid request</html>'), fallback)
})
