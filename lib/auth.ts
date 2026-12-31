// Single-password sign-in for everything that can spend the owner's API keys.
// Local development needs no password. A deployment without one stays closed.
import { createHash, createHmac, scryptSync, timingSafeEqual } from 'node:crypto'

export const SESSION_COOKIE = 'voxguard_session'
export const SESSION_SECONDS = 8 * 60 * 60
export const MIN_PASSWORD_CHARS = 12

const configured = () => process.env.VOXGUARD_PASSWORD ?? ''
export const isPasswordUsable = () => configured().length >= MIN_PASSWORD_CHARS
const isDeployment = () => Boolean(process.env.VOXGUARD_ALLOWED_HOSTS || process.env.RENDER || process.env.VERCEL)

// Derived from the password, so changing the password signs everyone out.
let cached: { password: string; key: Buffer } | undefined
function signingKey() {
  const password = configured()
  if (cached?.password !== password) cached = { password, key: scryptSync(password, 'voxguard-session', 32) }
  return cached.key
}

const sign = (value: string) => createHmac('sha256', signingKey()).update(value).digest('base64url')
const digest = (value: string) => createHash('sha256').update(value).digest()
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))

export const passwordMatches = (attempt: string) => isPasswordUsable() && same(attempt, configured())

export function createSession(now = Date.now()) {
  const expires = String(Math.floor(now / 1000) + SESSION_SECONDS)
  return `${expires}.${sign(expires)}`
}

export function isValidSession(token: string, now = Date.now()) {
  const [expires, signature, ...rest] = token.split('.')
  if (!expires || !signature || rest.length || !/^\d+$/.test(expires)) return false
  return same(signature, sign(expires)) && Number(expires) > now / 1000
}

/** `cookieHeader` is the raw Cookie request header. */
export function hasAccess(cookieHeader: string, hostname: string) {
  if (!configured()) return !isDeployment() && ['localhost', '127.0.0.1', '[::1]'].includes(hostname)
  if (!isPasswordUsable()) return false
  return cookieHeader.split(';').some((part) => {
    const [name, ...value] = part.trim().split('=')
    return name === SESSION_COOKIE && isValidSession(value.join('='))
  })
}
