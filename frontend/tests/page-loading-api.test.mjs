import test, { after, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import axios from 'axios'
import { createServer } from 'vite'

let server, api, getShared, loading
let handleRead, handleRefresh
let nextFrame = 0
const frames = new Map()
const storage = new Map()
const originalAdapter = axios.defaults.adapter
const originalWindow = globalThis.window
const originalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
const deferred = () => Promise.withResolvers()
const tick = () => new Promise((resolve) => setImmediate(resolve))
const success = (config, data = []) => ({ data, config, status: 200, statusText: 'OK', headers: {} })
const failure = (config, status = 503) => new axios.AxiosError('Unavailable', 'ERR_BAD_RESPONSE', config, null,
  { config, status, data: {}, headers: {}, statusText: 'Unavailable' })
const paint = () => {
  const current = [...frames.values()]
  frames.clear()
  current.forEach((callback) => callback())
}
const settle = () => { paint(); paint() }

before(async () => {
  globalThis.window = Object.assign(new EventTarget(), {
    requestAnimationFrame(callback) { frames.set(++nextFrame, callback); return nextFrame },
    cancelAnimationFrame(id) { frames.delete(id) },
  })
  globalThis.localStorage = {
    getItem: (key) => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
    removeItem: (key) => storage.delete(key),
  }
  // All HTTP calls in this test use adapters; no server or real account is used.
  axios.defaults.adapter = (config) => handleRefresh(config)
  server = await createServer({ configFile: false, cacheDir: 'node_modules/.vite-loading-tests',
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false }, appType: 'custom' })
  ;({ default: api, getShared } = await server.ssrLoadModule('/src/api.js'))
  ;({ pageLoading: loading } = await server.ssrLoadModule('/src/services/pageLoading.js'))
  api.defaults.adapter = (config) => handleRead(config)
})

beforeEach(() => {
  loading.cancel()
  frames.clear()
  storage.clear()
  storage.set('access', 'local-only-access')
  storage.set('refresh', 'local-only-refresh')
})

after(async () => {
  await server?.close()
  axios.defaults.adapter = originalAdapter
  if (originalWindow === undefined) delete globalThis.window
  else globalThis.window = originalWindow
  if (originalStorage === undefined) delete globalThis.localStorage
  else Object.defineProperty(globalThis, 'localStorage', originalStorage)
})

test('real API interceptors wait for success and failure before revealing the page', async () => {
  const pending = new Map()
  handleRead = (config) => {
    const result = deferred()
    pending.set(config.url, { config, ...result })
    return result.promise
  }
  loading.begin()
  const patients = api.get('patients/')
  const referrals = api.get('referrals/').catch((error) => error)
  await tick()
  settle()
  assert.equal(loading.getSnapshot(), true)
  pending.get('patients/').resolve(success(pending.get('patients/').config, [{ id: 1 }]))
  assert.deepEqual((await patients).data, [{ id: 1 }])
  settle()
  assert.equal(loading.getSnapshot(), true)
  pending.get('referrals/').reject(failure(pending.get('referrals/').config))
  assert.equal((await referrals).response.status, 503)
  settle()
  assert.equal(loading.getSnapshot(), false)
})

test('deduplicated shared reads release the loader exactly once', async () => {
  const pending = deferred()
  let config, calls = 0
  handleRead = (request) => { config = request; calls += 1; return pending.promise }
  const first = getShared('patients/')
  const second = getShared('patients/')
  assert.equal(first, second)
  await tick()
  loading.begin()
  settle()
  assert.equal(loading.getSnapshot(), true)
  pending.resolve(success(config))
  await Promise.all([first, second])
  settle()
  assert.equal(calls, 1)
  assert.equal(loading.getSnapshot(), false)
})

test('a 401 refresh and retry keep the original page request pending', async () => {
  const refresh = deferred()
  const retry = deferred()
  let refreshConfig, retryConfig
  handleRefresh = (config) => { refreshConfig = config; return refresh.promise }
  handleRead = (config) => {
    if (!config._retry) return Promise.reject(failure(config, 401))
    retryConfig = config
    return retry.promise
  }
  loading.begin()
  const request = api.get('patients/')
  await tick()
  settle()
  assert.equal(loading.getSnapshot(), true)
  refresh.resolve(success(refreshConfig, { access: 'local-only-renewed' }))
  await tick()
  settle()
  assert.equal(loading.getSnapshot(), true)
  retry.resolve(success(retryConfig))
  await request
  settle()
  assert.equal(loading.getSnapshot(), false)
})

test('failed token refresh releases the original read and cannot leave the next page stuck', async () => {
  handleRefresh = (config) => Promise.reject(failure(config, 401))
  handleRead = (config) => Promise.reject(failure(config, 401))
  loading.begin()
  await assert.rejects(api.get('patients/'))
  settle()
  assert.equal(loading.getSnapshot(), false)
  loading.begin()
  settle()
  assert.equal(loading.getSnapshot(), false)
})

test('an aborted API read releases the popup and preserves cancellation for the caller', async () => {
  handleRead = (config) => new Promise((_resolve, reject) => {
    config.signal.addEventListener('abort', () => reject(new axios.CanceledError('Cancelled', config)), { once: true })
  })
  loading.begin()
  const abort = new AbortController()
  const request = api.get('patients/', { signal: abort.signal })
  const rejected = assert.rejects(request, (error) => axios.isCancel(error))
  await tick()
  settle()
  assert.equal(loading.getSnapshot(), true)
  abort.abort()
  await rejected
  settle()
  assert.equal(loading.getSnapshot(), false)
})
