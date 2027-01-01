import { isCodeSwitched, mergeLanguageDetections } from './code-switch.ts'
import { detectLanguages, languageListDisplay, normalizeLanguageText } from './detect.ts'
import { conceptNames, detectSecurityConcepts } from './security-concepts.ts'
import {
  LANGUAGE_IDS,
  LANGUAGE_NAMES,
  LANGUAGE_VALIDATION_STATUS,
  RESPONSE_LANGUAGE_PREFERENCES,
  SECURITY_CONCEPTS,
  SECRET_CONCEPTS,
  VALIDATION_STATUS,
} from './taxonomy.ts'

const NUMERIC_SECRET_PATTERN = /\b[0-9][0-9\s-]{1,11}[0-9]\b/g
const RECOVERY_SECRET_PATTERN = /\b[A-Z0-9][A-Z0-9-]{4,31}[A-Z0-9]\b/gi
const AMOUNT_CONTEXT_BEFORE = /\b(?:transfer|amount|balance|reference|transaction|reward|points?|year|account|naira|ngn)\b[^.!?\n]{0,35}$/i
const CURRENCY_AFTER = /^\s*(?:naira|ngn|usd|dollars?|eur|euro|gbp|pounds?)\b/i

const SECRET_LABELS = [
  {
    category: 'OTP',
    pattern:
      /\b(?:otp|one[-\s]?time (?:password|passcode)|verification code|security code|login code|2fa code|two[-\s]?factor code|koodu otp|lambar otp|code wey dem send|koodu)\b/gi,
  },
  { category: 'PIN', pattern: /\b(?:pin|atm pin|personal identification number|pin mi|pin dina|pin m)\b/gi },
  {
    category: 'PASSWORD',
    pattern: /\b(?:password|passcode|login password|online banking password|okwuntughe)\b/gi,
  },
  {
    category: 'CVV',
    pattern:
      /\b(?:cvv|cvc|card security code|security code on (?:the )?card|three digits? on (?:the )?back|3 digits? on (?:the )?back)\b/gi,
  },
  {
    category: 'RECOVERY_CODE',
    pattern: /\b(?:recovery code|backup code|2fa recovery code)\b/gi,
    literalPattern: RECOVERY_SECRET_PATTERN,
  },
]

const ASSOCIATION = /(?:^\s*(?:[:=,]\s*)?$|\b(?:is|was|na|be|sent|received|got|texted|came|arrived|from|to me|just|wey dem send|dem send|dina|mi|m)\b|[:=,])/i

function isClearlyAmountOrReference(source, start, end) {
  const before = source.slice(Math.max(0, start - 48), start)
  const after = source.slice(end, end + 18)
  const previous = source[start - 1] || ''
  const next = source[end] || ''
  return (
    /\d/.test(previous) ||
    /\d/.test(next) ||
    (previous === ',' && /\d/.test(source[start - 2] || '')) ||
    (next === ',' && /\d/.test(source[end + 1] || '')) ||
    /[₦$€£]\s*$/.test(before) ||
    CURRENCY_AFTER.test(after) ||
    AMOUNT_CONTEXT_BEFORE.test(before)
  )
}

export function analyzeLanguageSecurity(textInput, { responseLanguagePreference = RESPONSE_LANGUAGE_PREFERENCES.AUTO } = {}) {
  const detection = detectLanguages(textInput)
  const concepts = detectSecurityConcepts(detection.normalizedText, detection)
  const supportedResponseLanguage =
    responseLanguagePreference === RESPONSE_LANGUAGE_PREFERENCES.AUTO
      ? detection.responseLanguage
      : responseLanguagePreference
  return {
    detectedLanguages: detection.detectedLanguages,
    primaryLanguage: detection.primaryLanguage,
    primaryLanguageName: detection.primaryLanguageName,
    codeSwitched: detection.codeSwitched,
    validationStatus: detection.validationStatus,
    responseLanguagePreference,
    responseLanguage: supportedResponseLanguage,
    displayName: languageListDisplay(detection.detectedLanguages),
    normalizedText: detection.normalizedText,
    securityConcepts: conceptNames(concepts),
    conceptEvidence: concepts,
    confidence: detection.confidence,
  }
}

export function aggregateLanguageSecurity(turns = []) {
  const analyses = turns.map((turn) => analyzeLanguageSecurity(turn?.originalText || turn?.text || ''))
  const merged = mergeLanguageDetections(analyses)
  const securityConcepts = []
  for (const analysis of analyses) {
    for (const concept of analysis.securityConcepts) {
      if (!securityConcepts.includes(concept)) securityConcepts.push(concept)
    }
  }
  const primaryLanguage = merged.detectedLanguages[0] || LANGUAGE_IDS.ENGLISH
  return {
    detectedLanguages: merged.detectedLanguages.length ? merged.detectedLanguages : [LANGUAGE_IDS.ENGLISH],
    primaryLanguage,
    primaryLanguageName: LANGUAGE_NAMES[primaryLanguage],
    codeSwitched: isCodeSwitched(merged.detectedLanguages),
    validationStatus: LANGUAGE_VALIDATION_STATUS[primaryLanguage],
    responseLanguagePreference: RESPONSE_LANGUAGE_PREFERENCES.AUTO,
    responseLanguage:
      primaryLanguage === LANGUAGE_IDS.NIGERIAN_PIDGIN
        ? RESPONSE_LANGUAGE_PREFERENCES.PIDGIN
        : RESPONSE_LANGUAGE_PREFERENCES.ENGLISH,
    displayName: languageListDisplay(merged.detectedLanguages),
    securityConcepts,
  }
}

export function collectLanguageSecretRedactions(textInput, { contextWindowChars = 90 } = {}) {
  const source = String(textInput ?? '')
  const redactions = []
  for (const definition of SECRET_LABELS) {
    definition.pattern.lastIndex = 0
    let label
    while ((label = definition.pattern.exec(source)) !== null) {
      const windowStart = label.index + label[0].length
      const windowText = source.slice(windowStart, windowStart + contextWindowChars)
      const literalPattern = definition.literalPattern || NUMERIC_SECRET_PATTERN
      literalPattern.lastIndex = 0
      let literal
      while ((literal = literalPattern.exec(windowText)) !== null) {
        const start = windowStart + literal.index
        const end = start + literal[0].length
        if (!ASSOCIATION.test(windowText.slice(0, literal.index))) continue
        if (isClearlyAmountOrReference(source, start, end)) continue
        redactions.push({ start, end, category: definition.category, literal: literal[0] })
        break
      }
    }
  }
  return redactions.sort((a, b) => a.start - b.start)
}

export function warningForSecurityConcept(concept: string, language: string = LANGUAGE_IDS.ENGLISH) {
  const pidgin =
    language === LANGUAGE_IDS.NIGERIAN_PIDGIN ||
    language === RESPONSE_LANGUAGE_PREFERENCES.PIDGIN
  if (pidgin) {
    if (concept === SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER) {
      return 'No move money go any so-called safe account. End the call and contact your bank through their official app, number or website.'
    }
    return 'No give anybody that code. Keep am private.'
  }
  if (concept === SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER) {
    return "Don't move money to a so-called safe account. Verify through your bank's official channel."
  }
  return "Don't share that code. Keep it private."
}

export function isSecretSolicitationConcept(concept) {
  return SECRET_CONCEPTS.includes(concept)
}

export { normalizeLanguageText, LANGUAGE_IDS, RESPONSE_LANGUAGE_PREFERENCES, SECURITY_CONCEPTS, VALIDATION_STATUS }
