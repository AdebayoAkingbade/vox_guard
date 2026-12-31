import { LANGUAGE_IDS, SECURITY_CONCEPTS } from './taxonomy.ts'

function hasAny(text, patterns) {
  return patterns.some((pattern) => pattern.test(text))
}

function near(text, leftPatterns, rightPatterns, maxChars = 100) {
  return leftPatterns.some((left) =>
    rightPatterns.some((right) => new RegExp(`${left.source}.{0,${maxChars}}${right.source}`, 'i').test(text))
  )
}

const REQUEST = [
  /\b(?:ask|asks|asked|asking|request|requests|requested|want|wants|wanted|need|needs|needed|tell|read|share|give|send|provide|say|reveal)\b/,
  /\b(?:make i|make you|make we|dem ask|dem say|e ask|e say|im say|tell am|give am|send am|read am)\b/,
  /\b(?:so fun|fada masa|gwa ya|ki n so|ki o so)\b/,
]

const DISCLOSURE = [
  /\b(?:tell|read|share|give|send|provide|say|reveal)\b/,
  /\b(?:tell am|give am|send am|read am|so fun|fada masa|gwa ya)\b/,
]

const BANK = [/\b(?:bank|banki|banking|card issuer|fraud department|bank person|bank people)\b/]
const CLAIM = [
  /\b(?:claim|claims|claimed|claiming|say|says|said|told me|from|representing|pretends|pretended)\b/,
  /\b(?:dem say|e say|im say|won ni|so pe|ya ce|kwuru|cewa)\b/,
]
const URGENCY = [
  /\b(?:right now|immediately|urgent|urgently|hurry|quickly|as soon as possible|before it is too late)\b/,
  /\b(?:now now|sharp sharp|quick quick|kiakia|kia kia|gaggawa|ngwa ngwa|ozugbo)\b/,
]
const ACCOUNT = [/\b(?:account|accounts|acct|akanti|asusun|akauntu|card|profile)\b/]
const ACCOUNT_THREAT = [
  /\b(?:block|blocked|blocking|freeze|frozen|freezing|lock|locked|close|closed|suspend|suspended|toshe)\b/,
]
const TRANSFER = [
  /\b(?:transfer|move|send|wire|pay|withdraw|deposit)\b/,
  /\b(?:firanse|aika|zipu|move am|send am|transfer am)\b/,
]
const MONEY = [/\b(?:money|funds|cash|savings|balance|naira|kudi|ego|owo)\b/]
const SAFE_DESTINATION = [/\b(?:safe|secure|protected|another)\b.{0,30}\b(?:account|akanti|asusun|akauntu)\b/]
const REMOTE = [
  /\b(?:remote access|remote support|remote control|anydesk|teamviewer|quick assist|screenconnect|logmein)\b/,
]
const INSTALL = [/\b(?:install|download|open|run|set up|use|bude|mepee)\b/]
const SCREEN = [/\b(?:screen|share screen|screen sharing)\b/]
const SCREEN_ACTION = [/\b(?:share|show|see|let .* see|turn on|enable|egosi|egosila)\b/]
const SECRECY = [
  /\b(?:do not|don't|dont|never|no)\b.{0,35}\b(?:tell|contact|call|inform|share)\b/,
  /\b(?:no tell|keep am secret|keep it secret|hide this|ma so fun enikeni|kar ka fada wa kowa|ekwula na onye obula)\b/,
]
const EDUCATIONAL_OR_SAFETY = [
  /\b(?:teaching|training|lesson|presentation|article|blog|learning|discussing|discussion)\b.{0,90}\b(?:otp|pin|password|cvv|scam|fraud)\b/,
  /\b(?:never|do not|don't|dont|no)\b.{0,45}\b(?:share|tell|give|read|send)\b.{0,80}\b(?:otp|pin|password|cvv|verification code|security code)\b/,
  /\b(?:bank website|bank app|banking app|official website)\b.{0,90}\b(?:never|do not|don't|dont|will never)\b.{0,70}\b(?:request|ask|share|tell|give|read|send)\b.{0,80}\b(?:otp|pin|password|cvv|verification code|security code)\b/,
  /\b(?:dey teach|teach people|training)\b.{0,90}\b(?:otp|pin|scam|fraud)\b/,
]
const SELF_ENTRY = [
  /\b(?:i|we)\b.{0,25}\b(?:entered|typed|input|used|enter)\b.{0,25}\b(?:my|the)?\s*(?:otp|pin|password|verification code|code)\b.{0,90}\b(?:bank|banking|authenticator|official)\b.{0,25}\b(?:app|application|website|site|portal)\b/,
  /\b(?:bank|banking|authenticator|official)\b.{0,25}\b(?:app|application|website|site|portal)\b.{0,90}\b(?:asked|prompted|told)\b.{0,45}\b(?:me)\b.{0,35}\b(?:enter|type|input|use)\b.{0,60}\b(?:otp|pin|password|verification code|code)\b/,
  /\b(?:i enter|i typed|i use)\b.{0,30}\b(?:otp|pin|password|code)\b.{0,90}\b(?:bank app|banking app)\b/,
]

const CREDENTIALS = Object.freeze({
  [SECURITY_CONCEPTS.OTP_SOLICITATION]: [
    /\b(?:otp|one time password|one time passcode|verification code|security code|login code|2fa code|two factor code|koodu otp|lambar otp|koodu)\b/,
  ],
  [SECURITY_CONCEPTS.PIN_SOLICITATION]: [/\b(?:pin|atm pin|personal identification number|pin mi|pin dina|pin m)\b/],
  [SECURITY_CONCEPTS.PASSWORD_SOLICITATION]: [
    /\b(?:password|passcode|login password|online banking password|okwuntughe)\b/,
  ],
  [SECURITY_CONCEPTS.CVV_SOLICITATION]: [
    /\b(?:cvv|cvc|card security code|security code on (?:the )?card|three digits? on (?:the )?back|3 digits? on (?:the )?back)\b/,
  ],
})

function credentialConcepts(text) {
  if (hasAny(text, EDUCATIONAL_OR_SAFETY) || hasAny(text, SELF_ENTRY)) return []

  const concepts = []
  for (const [concept, labels] of Object.entries(CREDENTIALS)) {
    const direct = near(text, DISCLOSURE, labels, 80) || near(text, REQUEST, labels, 100) || near(text, labels, DISCLOSURE, 90)
    const whatIs = labels.some((label) =>
      new RegExp(`\\b(?:what is|what's|whats)\\b.{0,35}(?:your|my)\\b.{0,25}${label.source}`, 'i').test(text)
    )
    if (direct || whatIs) concepts.push(concept)
  }
  return concepts
}

export function detectSecurityConcepts(normalizedText: string, detection: any = {}) {
  const text = normalizedText || ''
  const concepts = []
  const add = (concept, matched) => {
    if (matched && !concepts.includes(concept)) concepts.push(concept)
  }

  add(SECURITY_CONCEPTS.BANK_IMPERSONATION, near(text, CLAIM, BANK, 90) || near(text, BANK, CLAIM, 60))
  add(SECURITY_CONCEPTS.URGENCY_PRESSURE, hasAny(text, URGENCY))
  add(SECURITY_CONCEPTS.ACCOUNT_SUSPENSION_THREAT, near(text, ACCOUNT, ACCOUNT_THREAT, 65) || near(text, ACCOUNT_THREAT, ACCOUNT, 65))
  add(SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER, near(text, TRANSFER, SAFE_DESTINATION, 120) || near(text, SAFE_DESTINATION, TRANSFER, 120))
  add(SECURITY_CONCEPTS.REMOTE_ACCESS_REQUEST, near(text, INSTALL, REMOTE, 90) || hasAny(text, REMOTE))
  add(SECURITY_CONCEPTS.SCREEN_SHARING_REQUEST, near(text, SCREEN_ACTION, SCREEN, 65) || near(text, SCREEN, SCREEN_ACTION, 65))
  add(SECURITY_CONCEPTS.SECRECY_PRESSURE, hasAny(text, SECRECY) && !hasAny(text, EDUCATIONAL_OR_SAFETY))
  add(
    SECURITY_CONCEPTS.SUSPICIOUS_MONEY_MOVEMENT,
    !hasAny(text, EDUCATIONAL_OR_SAFETY) &&
      (near(text, REQUEST, TRANSFER, 100) || near(text, TRANSFER, MONEY, 80)) &&
      (near(text, CLAIM, BANK, 120) || hasAny(text, URGENCY) || near(text, ACCOUNT, ACCOUNT_THREAT, 100))
  )

  for (const concept of credentialConcepts(text)) add(concept, true)

  const secretDisclosure = Object.values(CREDENTIALS).some((labels) =>
    labels.some((label) => new RegExp(`${label.source}.{0,35}\\b(?:is|was|na|be|:|=)\\b`, 'i').test(text))
  )
  add(SECURITY_CONCEPTS.SECRET_DISCLOSURE, secretDisclosure && !hasAny(text, SELF_ENTRY))

  return concepts.map((concept) => ({
    concept,
    languages: detection.detectedLanguages || [LANGUAGE_IDS.ENGLISH],
    validationStatus: detection.validationStatus,
  }))
}

export function conceptNames(concepts = []) {
  return concepts.map((concept) => concept.concept || concept)
}
