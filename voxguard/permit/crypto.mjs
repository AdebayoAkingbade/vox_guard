import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

import { stableStringify } from '../firewall/evidence.mjs'

const SIGNATURE_PREFIX = 'hmac_sha256_'

export function randomSecret() {
  return randomBytes(32).toString('base64url')
}

export function randomNonce() {
  return randomBytes(24).toString('base64url')
}

export function signPermitPayload(payload, secret) {
  const digest = createHmac('sha256', secret).update(stableStringify(payload)).digest('base64url')
  return `${SIGNATURE_PREFIX}${digest}`
}

export function verifyPermitSignature(payload, signature, secret) {
  if (!payload || typeof signature !== 'string' || !signature.startsWith(SIGNATURE_PREFIX)) return false
  const expected = signPermitPayload(payload, secret)
  const actualBytes = Buffer.from(signature)
  const expectedBytes = Buffer.from(expected)
  if (actualBytes.length !== expectedBytes.length) return false
  return timingSafeEqual(actualBytes, expectedBytes)
}
