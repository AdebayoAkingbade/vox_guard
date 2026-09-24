import { shortFingerprint } from '../firewall/evidence.mjs'
import { redactSecretText } from '../shield/index.mjs'

function redact(value) {
  if (typeof value === 'string') return redactSecretText(value).redacted
  if (Array.isArray(value)) return value.map(redact)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([key]) => !/secret|signature|password|pin|otp|cvv|credential/i.test(key))
        .map(([key, item]) => [key, redact(item)])
    )
  }
  return value
}

export function createAuditLog({ now = () => new Date().toISOString() } = {}) {
  const events = []

  return {
    record(type, details = {}) {
      const event = Object.freeze({
        auditId: `audit_${shortFingerprint({ type, details: redact(details), at: now(), index: events.length })}`,
        type,
        at: now(),
        details: redact(details),
      })
      events.push(event)
      return event
    },

    events() {
      return [...events]
    },

    count(type) {
      return type ? events.filter((event) => event.type === type).length : events.length
    },
  }
}
