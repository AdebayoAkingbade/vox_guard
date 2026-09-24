import { detectRiskSignals, normalizeText, normalizeTurn, RISK_SIGNALS, SECRET_SOLICITATION_SIGNALS } from '../risk/index.mjs'

export const SECRET_SHIELD_REDACTION = '[REDACTED]'

export const SECRET_CATEGORIES = Object.freeze({
  OTP: 'OTP',
  PIN: 'PIN',
  PASSWORD: 'PASSWORD',
  CVV: 'CVV',
  RECOVERY_CODE: 'RECOVERY_CODE',
  CARD_NUMBER: 'CARD_NUMBER',
})

export const EARLY_PROTECTIVE_SIGNALS = Object.freeze({
  SECRET_DISCLOSURE: 'SECRET_DISCLOSURE',
  OTP_SOLICITATION: RISK_SIGNALS.OTP_SOLICITATION,
  PIN_SOLICITATION: RISK_SIGNALS.PIN_SOLICITATION,
  PASSWORD_SOLICITATION: RISK_SIGNALS.PASSWORD_SOLICITATION,
  CVV_SOLICITATION: RISK_SIGNALS.CVV_SOLICITATION,
  SAFE_ACCOUNT_TRANSFER: RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER,
})

const SECRET_KEY_PATTERN = /secret|signature|password|passcode|pin|otp|cvv|cvc|credential|token|authorization|api[-_ ]?key|nonce/i

const BENIGN_PATTERNS = [
  /\b(i|we)\s+(entered|typed|input|used)\s+(my|the)?\s*(otp|pin|password|passcode|verification code)\b.{0,80}\b(bank|banking|authenticator|official)\s+(app|application|website|site|portal)\b/i,
  /\b(bank|banking|authenticator|official)\s+(app|application|website|site|portal)\b.{0,80}\b(asked|prompted|told)\s+me\b.{0,50}\b(enter|type|input)\b.{0,50}\b(otp|pin|password|passcode|verification code)\b/i,
  /\b(never|do not|don't|dont|should not|shouldn't)\b.{0,80}\b(share|tell|give|read|send)\b.{0,80}\b(otp|pin|password|passcode|cvv|cvc|verification code)\b/i,
  /\b(article|blog|training|lesson|presentation|discussing|discussion|learn(?:ing)?|teaching)\b.{0,80}\b(otp|pin|password|passcode|cvv|cvc|scam|fraud)\b/i,
]

const CONTEXT_REDACTIONS = [
  {
    category: SECRET_CATEGORIES.OTP,
    pattern:
      /\b((?:otp|one[-\s]?time (?:password|passcode)|verification code|security code|login code|2fa code|two[-\s]?factor code)\s*(?:is|:|=|was|that was sent is|that came is)?\s*)([0-9][0-9\s-]{3,11}[0-9])\b/gi,
  },
  {
    category: SECRET_CATEGORIES.PIN,
    pattern: /\b((?:pin|atm pin|personal identification number)\s*(?:is|:|=|was)?\s*)([0-9][0-9\s-]{2,7}[0-9])\b/gi,
  },
  {
    category: SECRET_CATEGORIES.CVV,
    pattern:
      /\b((?:cvv|cvc|card security code|security code on (?:the )?card|three digits? on (?:the )?back|3 digits? on (?:the )?back)\s*(?:is|:|=|was)?\s*)([0-9][0-9\s-]{1,4}[0-9])\b/gi,
  },
  {
    category: SECRET_CATEGORIES.RECOVERY_CODE,
    pattern: /\b((?:recovery code|backup code|2fa recovery code)\s*(?:is|:|=|was)?\s*)([A-Z0-9][A-Z0-9\s-]{5,31}[A-Z0-9])\b/gi,
  },
]

const PASSWORD_PATTERN =
  /\b((?:password|passcode|login password|online banking password)\s*(?:is|:|=|was)?\s*)(["']?)([^\s"'.!,?;:]{4,64})\2/gi

const CARD_NUMBER_PATTERN = /\b(?:\d[ -]?){13,19}\b/g

function digitsOnly(value) {
  return String(value || '').replace(/\D+/g, '')
}

function luhnCheck(number) {
  const digits = digitsOnly(number)
  if (digits.length < 13 || digits.length > 19) return false
  let sum = 0
  let doubleNext = false
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let digit = Number(digits[i])
    if (doubleNext) {
      digit *= 2
      if (digit > 9) digit -= 9
    }
    sum += digit
    doubleNext = !doubleNext
  }
  return sum % 10 === 0
}

function uniqueCategories(matches) {
  return [...new Set(matches.map((match) => match.category))]
}

function makeMatch(category, literal) {
  return {
    category,
    length: String(literal || '').length,
  }
}

export function redactSecretText(text) {
  const original = String(text ?? '')
  const matches = []
  let redacted = original

  for (const definition of CONTEXT_REDACTIONS) {
    redacted = redacted.replace(definition.pattern, (full, prefix, literal) => {
      matches.push(makeMatch(definition.category, literal))
      return `${prefix}${SECRET_SHIELD_REDACTION}`
    })
  }

  redacted = redacted.replace(PASSWORD_PATTERN, (full, prefix, quote, literal) => {
    matches.push(makeMatch(SECRET_CATEGORIES.PASSWORD, literal))
    return `${prefix}${quote || ''}${SECRET_SHIELD_REDACTION}${quote || ''}`
  })

  redacted = redacted.replace(CARD_NUMBER_PATTERN, (literal) => {
    if (!luhnCheck(literal)) return literal
    matches.push(makeMatch(SECRET_CATEGORIES.CARD_NUMBER, literal))
    return SECRET_SHIELD_REDACTION
  })

  return {
    text: redacted,
    redacted,
    changed: redacted !== original,
    categories: uniqueCategories(matches),
    matches,
  }
}

export function redactSecretPayload(value) {
  if (typeof value === 'string') return redactSecretText(value).redacted
  if (Array.isArray(value)) return value.map((item) => redactSecretPayload(item))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        SECRET_KEY_PATTERN.test(key) ? SECRET_SHIELD_REDACTION : redactSecretPayload(item),
      ])
    )
  }
  return value
}

export function redactTranscriptEvent(event) {
  if (!event || typeof event !== 'object') return event
  const safe = { ...event }
  if (typeof safe.text === 'string') safe.text = redactSecretText(safe.text).redacted
  if (typeof safe.transcript === 'string') safe.transcript = redactSecretText(safe.transcript).redacted
  return safe
}

export function containsRawSecret(value) {
  const text = typeof value === 'string' ? value : JSON.stringify(value)
  if (!text) return false
  const redacted = redactSecretText(text)
  if (redacted.changed) return true
  return SECRET_KEY_PATTERN.test(text) && /\b\d{3,19}\b/.test(text)
}

function hasBenignContext(text) {
  return BENIGN_PATTERNS.some((pattern) => pattern.test(text))
}

function secretDisclosureSignal(text) {
  if (hasBenignContext(text)) return null
  const redacted = redactSecretText(text)
  if (!redacted.changed) return null
  const normalized = normalizeText(text)
  if (!/\b(my|the)\b.{0,25}\b(otp|pin|password|passcode|cvv|cvc|verification code|recovery code)\b/.test(normalized)) {
    return null
  }
  return {
    signal: EARLY_PROTECTIVE_SIGNALS.SECRET_DISCLOSURE,
    categories: redacted.categories,
    warning: "Don't share that code. Keep it private.",
  }
}

function warningForSignal(signal) {
  if (signal === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER) {
    return "Don't move money to a so-called safe account. Verify through your bank's official channel."
  }
  return "Don't share that code. Keep it private."
}

export function detectEarlyProtectiveSignal(text, { itemId = null } = {}) {
  const raw = String(text ?? '')
  if (!raw.trim() || hasBenignContext(raw)) return null

  const disclosure = secretDisclosureSignal(raw)
  if (disclosure) {
    return {
      ...disclosure,
      itemId,
      redactedText: redactSecretText(raw).redacted,
      advisoryOnly: true,
    }
  }

  const safeText = redactSecretText(raw).redacted
  const turn = normalizeTurn({ speaker: 'USER', text: safeText }, 0)
  const findings = detectRiskSignals([turn])
  const highConfidenceFinding = findings.find(
    (finding) =>
      SECRET_SOLICITATION_SIGNALS.includes(finding.signal) || finding.signal === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER
  )
  if (!highConfidenceFinding) return null

  return {
    signal: highConfidenceFinding.signal,
    itemId,
    redactedText: safeText,
    warning: warningForSignal(highConfidenceFinding.signal),
    advisoryOnly: true,
  }
}

export function createEarlyProtectiveMonitor({ cooldownMs = 8000, now = () => Date.now() } = {}) {
  const warnedByItem = new Map()
  const warnedSignals = new Map()

  return {
    observe({ text, itemId = 'partial', timestamp } = {}) {
      const at = typeof timestamp === 'number' ? timestamp : now()
      const signal = detectEarlyProtectiveSignal(text, { itemId })
      if (!signal) return null

      const itemKey = `${itemId}:${signal.signal}`
      if (warnedByItem.has(itemKey)) return null

      const lastAt = warnedSignals.get(signal.signal) || 0
      if (lastAt && at - lastAt < cooldownMs) return null

      warnedByItem.set(itemKey, at)
      warnedSignals.set(signal.signal, at)
      return {
        ...signal,
        at,
      }
    },
    reset() {
      warnedByItem.clear()
      warnedSignals.clear()
    },
  }
}
