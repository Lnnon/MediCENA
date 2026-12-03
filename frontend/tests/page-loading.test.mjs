import test from 'node:test'
import assert from 'node:assert/strict'
import { createPageLoadingController } from '../src/services/pageLoading.js'

function setup() {
  let frameId = 0
  const frames = new Map()
  const controller = createPageLoadingController({
    scheduleFrame(callback) { frames.set(++frameId, callback); return frameId },
    cancelFrame(id) { frames.delete(id) },
  })
  const paint = () => {
    const current = [...frames.values()]
    frames.clear()
    current.forEach((callback) => callback())
  }
  return { controller, paint, settle: () => { paint(); paint() } }
}

test('a slow page stays covered until all independent data reads settle', () => {
  const { controller, settle } = setup()
  controller.begin()
  const patients = controller.startRequest({ method: 'get' })
  const referrals = controller.startRequest({ method: 'get' })
  for (let i = 0; i < 100; i += 1) settle()
  assert.equal(controller.getSnapshot(), true)
  controller.finishRequest(patients)
  settle()
  assert.equal(controller.getSnapshot(), true)
  controller.finishRequest(referrals)
  assert.equal(controller.getSnapshot(), true)
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('a fast or already loaded page has no artificial minimum duration', () => {
  const { controller, settle } = setup()
  controller.begin()
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('a dependent read started by a response effect keeps the popup open', () => {
  const { controller, paint, settle } = setup()
  controller.begin()
  const first = controller.startRequest({ method: 'get' })
  controller.finishRequest(first)
  paint()
  const second = controller.startRequest({ method: 'get' })
  settle()
  assert.equal(controller.getSnapshot(), true)
  controller.finishRequest(second)
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('a navigation waits for an existing shared dashboard request', () => {
  const { controller, settle } = setup()
  const existing = controller.startRequest({ method: 'get' })
  assert.equal(controller.getSnapshot(), false)
  controller.begin()
  settle()
  assert.equal(controller.getSnapshot(), true)
  controller.finishRequest(existing)
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('background refreshes, saves and an opted-out read never reopen the popup', () => {
  const { controller, settle } = setup()
  const background = controller.startRequest({ method: 'get' })
  settle()
  assert.equal(controller.getSnapshot(), false)
  controller.finishRequest(background)
  controller.begin()
  controller.startRequest({ method: 'post' })
  controller.startRequest({ method: 'get', pageLoading: false })
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('logout cancels the popup and late responses do not restore it', () => {
  const { controller, settle } = setup()
  controller.begin()
  const old = controller.startRequest({ method: 'get' })
  controller.cancel()
  const next = controller.startRequest({ method: 'get' })
  controller.finishRequest(old)
  controller.finishRequest(next)
  settle()
  assert.equal(controller.getSnapshot(), false)
})

test('a token-refresh retry is one pending read and duplicate completion is safe', () => {
  const { controller, settle } = setup()
  controller.begin()
  const original = controller.startRequest({ method: 'get' })
  const retry = controller.startRequest({ ...original })
  settle()
  assert.equal(controller.getSnapshot(), true)
  controller.finishRequest(retry)
  controller.finishRequest(original)
  controller.finishRequest(undefined)
  settle()
  assert.equal(controller.getSnapshot(), false)
})
