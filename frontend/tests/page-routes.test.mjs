import test from 'node:test'
import assert from 'node:assert/strict'
import { applicationPath, publicPage, syncPageAddress, workspacePage, workspacePath, workspacePages } from '../src/services/pageRoutes.js'

const address = (path) => new URL(path, 'http://localhost:5173')

test('an existing CHO session clears the old admin path and landing anchor', () => {
  const oldAddress = address('/admin#how-it-works')
  assert.equal(applicationPath('cho', oldAddress), '/cho/dashboard')
  assert.equal(workspacePage('cho', oldAddress), 'dashboard')
  assert.equal(applicationPath('login', oldAddress), '/login')
})

test('workspace pages survive refresh and the application does not reset a selected page', () => {
  for (const [role, pages] of Object.entries(workspacePages)) {
    for (const page of Object.keys(pages)) {
      const path = workspacePath(role, page)
      assert.equal(workspacePage(role, address(path)), page, `${role}: ${page}`)
      assert.equal(applicationPath(role, address(path)), path)
      assert.equal(workspacePage(role, address(`${path}/`)), page)
    }
  }
})

test('a different account URL and unknown pages cannot select another account workspace', () => {
  assert.equal(applicationPath('bhc', address('/cho/staff/users')), '/bhc/dashboard')
  assert.equal(workspacePage('bhc', address('/cho/medicine/requests')), 'dashboard')
  assert.equal(applicationPath('cho', address('/cho/missing-page#how-it-works')), '/cho/dashboard')
  assert.equal(applicationPath('patientFirstLoginPassword', address('/patient/dashboard')), '/patient/change-password')
})

test('registration camera-return and password reset links still resolve after refresh', () => {
  assert.equal(publicPage(address('/register#register')), 'register')
  assert.equal(publicPage(address('/#register')), 'register')
  assert.equal(applicationPath('register', address('/login')), '/register#register')
  const reset = address('/#reset-password?uid=example&token=example-token')
  assert.equal(publicPage(reset), 'passwordReset')
  assert.equal(applicationPath('passwordReset', reset), '/reset-password#reset-password?uid=example&token=example-token')
  assert.equal(publicPage(address('/reset-password')), 'passwordReset')
  assert.equal(applicationPath('login', reset), '/login')
  assert.equal(publicPage(address('/login')), 'login')
})

test('landing anchors stay on the landing page and never carry into workspaces', () => {
  const section = address('/#how-it-works')
  assert.equal(publicPage(section), 'landing')
  assert.equal(applicationPath('landing', section), '/#how-it-works')
  assert.equal(applicationPath('cho', section), '/cho/dashboard')
})

test('initial cleanup replaces the old URL while page navigation keeps Back and Forward history', () => {
  const entries = ['/admin#how-it-works']
  let index = 0
  const browser = {
    get location() { return address(entries[index]) },
    history: {
      state: null,
      replaceState(_state, _title, path) { entries[index] = path },
      pushState(_state, _title, path) { entries.splice(index + 1); entries.push(path); index += 1 },
    },
  }
  syncPageAddress(applicationPath('cho', browser.location), { replace: true, browser })
  syncPageAddress('/cho/patients', { browser })
  syncPageAddress('/cho/health-map', { browser })
  syncPageAddress('/cho/health-map', { browser })
  assert.deepEqual(entries, ['/cho/dashboard', '/cho/patients', '/cho/health-map'])
  index -= 1
  assert.equal(workspacePage('cho', browser.location), 'patients')
  index += 1
  assert.equal(workspacePage('cho', browser.location), 'healthMap')
  syncPageAddress('/login', { browser })
  assert.equal(browser.location.hash, '')
  assert.equal(publicPage(browser.location), 'login')
})
