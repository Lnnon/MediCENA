import test from 'node:test'
import assert from 'node:assert/strict'
import { supportsLiveCamera } from '../src/services/cameraCapture.js'

test('a phone on LAN HTTP uses photo capture without requesting live camera access', () => {
  let requests = 0
  const environment = {
    isSecureContext: false,
    navigator: { mediaDevices: { getUserMedia() { requests += 1 } } },
  }
  assert.equal(supportsLiveCamera(environment), false)
  assert.equal(requests, 0)
  assert.equal(supportsLiveCamera({ isSecureContext: false, navigator: {} }), false)
})

test('HTTPS and localhost allow a live preview when the media API is available', () => {
  const environment = { isSecureContext: true, navigator: { mediaDevices: { getUserMedia() {} } } }
  assert.equal(supportsLiveCamera(environment), true)
})

test('browsers without a working media API use photo capture even in a secure context', () => {
  for (const navigator of [undefined, {}, { mediaDevices: {} }, { mediaDevices: { getUserMedia: null } }]) {
    assert.equal(supportsLiveCamera({ isSecureContext: true, navigator }), false)
  }
  assert.equal(supportsLiveCamera({}), false)
})
