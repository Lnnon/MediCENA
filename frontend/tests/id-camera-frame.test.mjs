import assert from 'node:assert/strict'
import test from 'node:test'
import { idCaptureBounds } from '../src/services/idCameraFrame.js'

test('mobile cover preview captures only the centered portrait guide', () => {
  const result = idCaptureBounds({ videoWidth: 1920, videoHeight: 1080, previewWidth: 360, previewHeight: 540, guideWidth: 252, guideHeight: 400 })
  assert.deepEqual(result, { x: 708, y: 140, width: 504, height: 800 })
})

test('desktop landscape capture follows the guide after vertical cover cropping', () => {
  const result = idCaptureBounds({ videoWidth: 1080, videoHeight: 1920, previewWidth: 800, previewHeight: 450, guideWidth: 640, guideHeight: 400 })
  assert.equal(result.width, 864)
  assert.equal(result.height, 540)
  assert.equal(result.x, 108)
  assert.equal(result.y, 690)
})

test('capture bounds stay inside the source image and reject unready video', () => {
  const source = { videoWidth: 640, videoHeight: 480, previewWidth: 320, previewHeight: 240, guideWidth: 1000, guideHeight: 1000 }
  assert.deepEqual(idCaptureBounds(source), { x: 0, y: 0, width: 640, height: 480 })
  for (const key of Object.keys(source)) {
    for (const invalid of [0, NaN, -1, undefined]) assert.throws(() => idCaptureBounds({ ...source, [key]: invalid }), /Wait for the camera/)
  }
})
