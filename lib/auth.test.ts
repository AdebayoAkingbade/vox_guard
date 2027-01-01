import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { createSession, hasAccess, passwordMatches, SESSION_COOKIE, SESSION_SECONDS, isValidSession } from './auth.ts'
import { isTrustedRequest } from './http.ts'

const PASSWORD = 'correct-horse-battery'
const cookie = (token: string) => `${SESSION_COOKIE}=${token}`

afterEach(() => {
  delete process.env.VOXGUARD_PASSWORD
  delete process.env.VOXGUARD_ALLOWED_HOSTS
  delete process.env.RENDER
  delete process.env.VERCEL
  delete process.env.VERCEL_URL
})

test('local use without a password stays open', () => {
  assert.equal(hasAccess('', 'localhost'), true)
  assert.equal(hasAccess('', 'example.com'), false)
})

test('a deployment without a password is closed, even to a spoofed local host', () => {
  process.env.VOXGUARD_ALLOWED_HOSTS = 'app.example.com'
  assert.equal(hasAccess('', 'app.example.com'), false)
  assert.equal(hasAccess('', 'localhost'), false)
})

test('a short password is refused', () => {
  process.env.VOXGUARD_PASSWORD = 'short'
  assert.equal(passwordMatches('short'), false)
  assert.equal(hasAccess(cookie(createSession()), 'localhost'), false)
})

test('only a signed, unexpired session is accepted', () => {
  process.env.VOXGUARD_PASSWORD = PASSWORD
  const token = createSession()
  const [expires, signature] = token.split('.')
  assert.equal(passwordMatches(PASSWORD), true)
  assert.equal(passwordMatches('wrong-password-here'), false)
  assert.equal(hasAccess(cookie(token), 'app.example.com'), true)
  assert.equal(hasAccess('', 'localhost'), false)
  assert.equal(isValidSession(`${Number(expires) + 60}.${signature}`), false)
  assert.equal(isValidSession(token, Date.now() + (SESSION_SECONDS + 1) * 1000), false)
  process.env.VOXGUARD_PASSWORD = `${PASSWORD}-changed`
  assert.equal(isValidSession(token), false)
})

test('billed routes refuse a deployed visitor who has not signed in', () => {
  process.env.VOXGUARD_ALLOWED_HOSTS = 'app.example.com'
  process.env.VOXGUARD_PASSWORD = PASSWORD
  const request = (headers: Record<string, string>) =>
    new Request('https://app.example.com/token', { headers: { host: 'app.example.com', ...headers } })
  assert.equal(isTrustedRequest(request({})), false)
  assert.equal(isTrustedRequest(request({ cookie: cookie(createSession()) })), true)
})

test('on Vercel its own address is allowed, but only after sign-in', () => {
  process.env.VERCEL = '1'
  process.env.VERCEL_URL = 'vox-guard.vercel.app'
  const request = (headers: Record<string, string>) =>
    new Request('https://vox-guard.vercel.app/token', { headers: { host: 'vox-guard.vercel.app', ...headers } })
  assert.equal(isTrustedRequest(request({})), false)
  process.env.VOXGUARD_PASSWORD = PASSWORD
  assert.equal(isTrustedRequest(request({})), false)
  assert.equal(isTrustedRequest(request({ cookie: cookie(createSession()) })), true)
})
