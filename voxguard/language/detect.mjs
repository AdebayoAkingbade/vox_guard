import {
  LANGUAGE_IDS,
  LANGUAGE_NAMES,
  LANGUAGE_VALIDATION_STATUS,
  RESPONSE_LANGUAGE_PREFERENCES,
} from './taxonomy.mjs'

export function normalizeLanguageText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, ' ')
    .replace(/[^\p{L}0-9'"$]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function hasAny(text, patterns) {
  return patterns.some((pattern) => pattern.test(text))
}

const LANGUAGE_MARKERS = Object.freeze({
  [LANGUAGE_IDS.NIGERIAN_PIDGIN]: [
    /\b(?:abeg|sha|dey|dem|wey|wetin|na|una|comot|wahala)\b/,
    /\b(?:make i|make you|make we|e say|im say|dem say|now now|sharp sharp|quick quick|no tell|no share)\b/,
  ],
  [LANGUAGE_IDS.YORUBA]: [
    /\b(?:owo|akanti|iroyin|koodu|asiri|kiakia|awon|won ni|fun un|ma so)\b/,
    /\b(?:ki n|ki o|so fun|firanse|ma ba enikeni)\b/,
  ],
  [LANGUAGE_IDS.HAUSA]: [
    /\b(?:kudi|asusun|lambar|sirri|gaggawa|cewa|masa|kar ka|kowa|za a)\b/,
    /\b(?:fada masa|aika kudi|toshe asusun|bude app)\b/,
  ],
  [LANGUAGE_IDS.IGBO]: [
    /\b(?:ego|akauntu|okwuntughe|nzuzo|ngwa ngwa|kwuru|gwa ya|onye obula)\b/,
    /\b(?:zipu ego|mepee app|egosila|ekwula|gwa ya|kwuru ka)\b/,
  ],
  [LANGUAGE_IDS.ENGLISH]: [
    /\b(?:caller|person|someone|bank|account|transfer|move|send|money|otp|pin|password|cvv|urgent|immediately|secret|screen|remote)\b/,
  ],
})

function scoreLanguage(text, language) {
  const patterns = LANGUAGE_MARKERS[language] || []
  return patterns.reduce((score, pattern) => score + (pattern.test(text) ? 1 : 0), 0)
}

function responsePreferenceForLanguage(language) {
  if (language === LANGUAGE_IDS.NIGERIAN_PIDGIN) return RESPONSE_LANGUAGE_PREFERENCES.PIDGIN
  if (language === LANGUAGE_IDS.YORUBA) return RESPONSE_LANGUAGE_PREFERENCES.YORUBA
  if (language === LANGUAGE_IDS.HAUSA) return RESPONSE_LANGUAGE_PREFERENCES.HAUSA
  if (language === LANGUAGE_IDS.IGBO) return RESPONSE_LANGUAGE_PREFERENCES.IGBO
  return RESPONSE_LANGUAGE_PREFERENCES.ENGLISH
}

export function detectLanguages(textInput) {
  const text = normalizeLanguageText(textInput)
  const scored = Object.values(LANGUAGE_IDS)
    .map((language) => ({ language, score: scoreLanguage(text, language) }))
    .filter((item) => item.score > 0)

  const sorted = scored.sort((a, b) => b.score - a.score || a.language.localeCompare(b.language))
  const topScore = sorted[0]?.score || 0
  const filtered = topScore > 1 ? sorted.filter((item) => item.score > 1 || item.language === LANGUAGE_IDS.ENGLISH) : sorted
  const detected = filtered
    .map((item) => item.language)

  if (!detected.length && text) detected.push(LANGUAGE_IDS.ENGLISH)
  if (detected.length > 1 && detected.includes(LANGUAGE_IDS.ENGLISH)) {
    detected.sort((a, b) => (a === LANGUAGE_IDS.ENGLISH ? 1 : b === LANGUAGE_IDS.ENGLISH ? -1 : 0))
  }

  const primaryLanguage = detected[0] || LANGUAGE_IDS.ENGLISH
  return {
    normalizedText: text,
    detectedLanguages: detected,
    primaryLanguage,
    primaryLanguageName: LANGUAGE_NAMES[primaryLanguage],
    codeSwitched: detected.length > 1,
    validationStatus: LANGUAGE_VALIDATION_STATUS[primaryLanguage],
    responseLanguage: responsePreferenceForLanguage(primaryLanguage),
    confidence: scored.some((item) => item.language === primaryLanguage && item.score > 1) ? 'HIGH' : 'MEDIUM',
  }
}

export function languageListDisplay(languages = []) {
  const names = languages.map((language) => LANGUAGE_NAMES[language] || language)
  return names.length ? names.join(' + ') : LANGUAGE_NAMES[LANGUAGE_IDS.ENGLISH]
}
