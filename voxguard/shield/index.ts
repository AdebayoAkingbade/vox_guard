import { detectRiskSignals, normalizeText, normalizeTurn, RISK_SIGNALS, SECRET_SOLICITATION_SIGNALS } from '../risk/index.ts'
import {
  analyzeLanguageSecurity,
  collectLanguageSecretRedactions,
  isSecretSolicitationConcept,
  warningForSecurityConcept,
} from '../language/index.ts'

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

const SECRET_CONTEXT_SEPARATOR = String.raw`(?:\s+(?:that was sent is|that came is|is|was)\s*[:=,]?\s*|\s*[:=,]\s*|\s+)`
// Keep contextual scans bounded so natural secret phrasing is caught without sweeping later transaction details.
const SECRET_CONTEXT_WINDOW_CHARS = 80
const CONTEXTUAL_NUMERIC_SECRET_PATTERN = /\b[0-9][0-9\s-]{1,11}[0-9]\b/g
const CONTEXTUAL_RECOVERY_SECRET_PATTERN = /\b[A-Z0-9][A-Z0-9-]{4,31}[A-Z0-9]\b/gi
const CURRENCY_OR_AMOUNT_AFTER_PATTERN = /^\s*(?:naira|ngn|usd|dollars?|eur|euro|gbp|pounds?)\b/i
const AMOUNT_CONTEXT_BEFORE_PATTERN =
  /\b(?:transfer|amount|balance|reference|transaction|reward|points?|year|account)\b[^.!?\n]{0,35}$/i
const CREDENTIAL_ASSOCIATION_PATTERN =
  /(?:^\s*(?:[:=,]\s*)?$|\b(?:is|was|sent|received|got|texted|came|arrived|from|to me|just)\b|[:=,])/i

const CONTEXTUAL_SECRET_LABELS = [
  {
    category: SECRET_CATEGORIES.OTP,
    pattern:
      /\b(?:otp|one[-\s]?time (?:password|passcode)|verification code|security code|login code|2fa code|two[-\s]?factor code|code\s+(?:i|we)\s+(?:received|got)|code\s+(?:they|the bank|bank|caller)\s+(?:sent|texted)|code\s+from\s+(?:the\s+)?bank)\b/gi,
  },
  {
    category: SECRET_CATEGORIES.PIN,
    pattern: /\b(?:pin|atm pin|personal identification number)\b/gi,
  },
  {
    category: SECRET_CATEGORIES.PASSWORD,
    pattern: /\b(?:password|passcode|login password|online banking password)\b/gi,
  },
  {
    category: SECRET_CATEGORIES.CVV,
    pattern:
      /\b(?:cvv|cvc|card security code|security code on (?:the )?card|three digits? on (?:the )?back|3 digits? on (?:the )?back)\b/gi,
  },
  {
    category: SECRET_CATEGORIES.RECOVERY_CODE,
    pattern: /\b(?:recovery code|backup code|2fa recovery code)\b/gi,
    literalPattern: CONTEXTUAL_RECOVERY_SECRET_PATTERN,
  },
]

function secretContextPattern(labels, literalPattern) {
  return new RegExp(String.raw`\b((?:${labels})${SECRET_CONTEXT_SEPARATOR})(${literalPattern})\b`, 'gi')
}

const CONTEXT_REDACTIONS = [
  {
    category: SECRET_CATEGORIES.OTP,
    pattern: secretContextPattern(
      String.raw`otp|one[-\s]?time (?:password|passcode)|verification code|security code|login code|2fa code|two[-\s]?factor code`,
      String.raw`[0-9][0-9\s-]{1,11}[0-9]`
    ),
  },
  {
    category: SECRET_CATEGORIES.PIN,
    pattern: secretContextPattern(
      String.raw`pin|atm pin|personal identification number`,
      String.raw`[0-9][0-9\s-]{1,7}[0-9]`
    ),
  },
  {
    category: SECRET_CATEGORIES.CVV,
    pattern: secretContextPattern(
      String.raw`cvv|cvc|card security code|security code on (?:the )?card|three digits? on (?:the )?back|3 digits? on (?:the )?back`,
      String.raw`[0-9][0-9\s-]{1,4}[0-9]`
    ),
  },
  {
    category: SECRET_CATEGORIES.RECOVERY_CODE,
    pattern: secretContextPattern(
      String.raw`recovery code|backup code|2fa recovery code`,
      String.raw`[A-Z0-9][A-Z0-9-]{4,31}[A-Z0-9]`
    ),
  },
]

const PASSWORD_PATTERN = new RegExp(
  String.raw`\b((?:password|passcode|login password|online banking password)${SECRET_CONTEXT_SEPARATOR})(["']?)([^\s"'.!,?;:]{4,64})\2`,
  'gi'
)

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

function isClearlyAmountOrReference(text, start, end) {
  const before = text.slice(Math.max(0, start - 48), start)
  const after = text.slice(end, end + 18)
  const previous = text[start - 1] || ''
  const next = text[end] || ''
  const previousCommaContinuesNumber = previous === ',' && /\d/.test(text[start - 2] || '')
  const nextCommaContinuesNumber = next === ',' && /\d/.test(text[end + 1] || '')

  if (/\d/.test(previous) || /\d/.test(next) || previousCommaContinuesNumber || nextCommaContinuesNumber) return true
  if (/[₦$€£]\s*$/.test(before)) return true
  if (CURRENCY_OR_AMOUNT_AFTER_PATTERN.test(after)) return true
  if (AMOUNT_CONTEXT_BEFORE_PATTERN.test(before)) return true
  return false
}

function hasCredentialAssociation(contextBeforeLiteral) {
  if (contextBeforeLiteral.includes(SECRET_SHIELD_REDACTION)) return false
  return CREDENTIAL_ASSOCIATION_PATTERN.test(contextBeforeLiteral)
}

function collectContextualSecretRedactions(text) {
  const redactions = []

  for (const definition of CONTEXTUAL_SECRET_LABELS) {
    definition.pattern.lastIndex = 0
    let label
    while ((label = definition.pattern.exec(text)) !== null) {
      const windowStart = label.index + label[0].length
      const window = text.slice(windowStart, windowStart + SECRET_CONTEXT_WINDOW_CHARS)
      const literalPattern = definition.literalPattern || CONTEXTUAL_NUMERIC_SECRET_PATTERN
      literalPattern.lastIndex = 0
      let literal
      while ((literal = literalPattern.exec(window)) !== null) {
        const start = windowStart + literal.index
        const end = start + literal[0].length
        const contextBeforeLiteral = window.slice(0, literal.index)
        if (!hasCredentialAssociation(contextBeforeLiteral)) continue
        if (isClearlyAmountOrReference(text, start, end)) continue
        redactions.push({
          start,
          end,
          category: definition.category,
          literal: literal[0],
        })
        break
      }
    }
  }

  return redactions.sort((a, b) => a.start - b.start)
}

function applyIndexedRedactions(text, redactions, matches) {
  let output = ''
  let cursor = 0
  for (const redaction of redactions) {
    if (redaction.start < cursor) continue
    output += text.slice(cursor, redaction.start) + SECRET_SHIELD_REDACTION
    cursor = redaction.end
    matches.push(makeMatch(redaction.category, redaction.literal))
  }
  return output + text.slice(cursor)
}

export function redactSecretText(text) {
  const original = String(text ?? '')
  const matches = []
  let redacted = original

  redacted = applyIndexedRedactions(redacted, collectLanguageSecretRedactions(redacted), matches)
  redacted = applyIndexedRedactions(redacted, collectContextualSecretRedactions(redacted), matches)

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
  redacted = redacted.replace(/\[\[REDACTED\]\]/g, SECRET_SHIELD_REDACTION)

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
  const language = analyzeLanguageSecurity(text)
  if (
    !/\b(my|the)\b.{0,25}\b(otp|pin|password|passcode|cvv|cvc|verification code|security code|2fa code|two factor code|recovery code)\b/.test(
      normalized
    ) &&
    !language.securityConcepts.includes('SECRET_DISCLOSURE')
  ) {
    return null
  }
  return {
    signal: EARLY_PROTECTIVE_SIGNALS.SECRET_DISCLOSURE,
    categories: redacted.categories,
    warning: warningForSecurityConcept('SECRET_DISCLOSURE', language.primaryLanguage),
    language,
  }
}

function warningForSignal(signal: string, language: string) {
  if (signal === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER) {
    return warningForSecurityConcept('SAFE_ACCOUNT_TRANSFER', language)
  }
  return warningForSecurityConcept(signal, language)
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
  const language = analyzeLanguageSecurity(safeText)
  const turn = normalizeTurn({ speaker: 'USER', text: safeText }, 0)
  const findings = detectRiskSignals([turn])
  const highConfidenceFinding = findings.find(
    (finding) =>
      SECRET_SOLICITATION_SIGNALS.includes(finding.signal) || finding.signal === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER
  )
  const languageConcept = language.securityConcepts.find(
    (concept) => isSecretSolicitationConcept(concept) || concept === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER
  )
  if (!highConfidenceFinding && !languageConcept) return null
  const signal = highConfidenceFinding?.signal || languageConcept

  return {
    signal,
    itemId,
    redactedText: safeText,
    warning: warningForSignal(signal, language.primaryLanguage),
    language,
    advisoryOnly: true,
  }
}

export function createEarlyProtectiveMonitor({ cooldownMs = 8000, now = () => Date.now() } = {}) {
  const warnedByItem = new Map()
  const warnedSignals = new Map()

  return {
    observe({ text, itemId = 'partial', timestamp }: { text?: string; itemId?: string; timestamp?: number } = {}) {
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
