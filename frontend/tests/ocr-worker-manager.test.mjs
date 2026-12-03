import test from 'node:test'
import assert from 'node:assert/strict'
import { createOcrWorkerManager } from '../src/services/ocrWorkerManager.js'

test('preparing and re-reading an ID reuse the same initialized worker', async () => {
  let created = 0
  const worker = { terminate: async () => {} }
  const manager = createOcrWorkerManager(async () => { created++; return worker })
  await manager.prepare()
  const first = await manager.acquire()
  await first.release()
  const second = await manager.acquire()
  assert.equal(first.worker, second.worker)
  assert.equal(created, 1)
  await second.release(true)
})

test('overlapping requests serialize and receive only their own progress events', async () => {
  let report
  const worker = { terminate: async () => {} }
  const manager = createOcrWorkerManager(async (logger) => { report = logger; return worker })
  const firstEvents = [], secondEvents = []
  const first = await manager.acquire((event) => firstEvents.push(event))
  let secondStarted = false
  const secondPromise = manager.acquire((event) => secondEvents.push(event)).then((lease) => { secondStarted = true; return lease })
  await Promise.resolve()
  assert.equal(secondStarted, false)
  report('first')
  await first.release()
  const second = await secondPromise
  report('second')
  assert.deepEqual(firstEvents, ['first'])
  assert.deepEqual(secondEvents, ['second'])
  await second.release(true)
})

test('a cancelled queued read does not interrupt the currently active ID', async () => {
  let terminated = 0
  const manager = createOcrWorkerManager(async () => ({ terminate: async () => { terminated++ } }))
  const first = await manager.acquire()
  const controller = new AbortController()
  const second = manager.acquire(() => {}, controller.signal)
  controller.abort()
  const rejected = assert.rejects(second, { name: 'AbortError' })
  assert.equal(terminated, 0)
  await first.release()
  await rejected
  const third = await manager.acquire()
  assert.equal(third.worker, first.worker)
  await third.release(true)
})

test('a timed-out worker is terminated and replaced before the next read', async () => {
  let created = 0, terminated = 0
  const manager = createOcrWorkerManager(async () => ({ id: ++created, terminate: async () => { terminated++ } }))
  const first = await manager.acquire()
  await first.release(true)
  const second = await manager.acquire()
  assert.notEqual(first.worker, second.worker)
  assert.equal(created, 2)
  assert.equal(terminated, 1)
  await second.release(true)
})

test('a worker download failure can be retried', async () => {
  let attempts = 0
  const manager = createOcrWorkerManager(async () => { if (++attempts === 1) throw new Error('offline'); return { terminate: async () => {} } })
  await assert.rejects(manager.acquire(), /offline/)
  const next = await manager.acquire()
  assert.equal(attempts, 2)
  await next.release(true)
})
