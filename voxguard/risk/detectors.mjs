import { CONFIDENCE, RISK_SIGNALS, SECRET_SOLICITATION_SIGNALS, SEVERITY } from './taxonomy.mjs'
import { analyzeLanguageSecurity, SECURITY_CONCEPTS } from '../language/index.mjs'

const DISCLOSURE_ACTION =
  String.raw`(?:tell|read|say|share|give|send|provide|dictate|repeat|recite|confirm|reveal|hand over)`
const REQUEST_VERB =
  String.raw`(?:ask|asks|asked|asking|request|requests|requested|requesting|told|tell|says|said|want|wants|wanted|need|needs|needed|demand|demands|demanded|instruct|instructs|instructed|pressure|pressures|pressured|pressuring)`
const MONEY_ACTION = String.raw`(?:transfer|move|send|wire|withdraw|deposit)`
const MONEY_TARGET = String.raw`(?:money|funds|cash|savings|balance)`

const SECRET_DEFINITIONS = [
  {
    signal: RISK_SIGNALS.OTP_SOLICITATION,
    label: 'OTP or verification code',
    target:
      String.raw`(?:\botp\b|\bone time (?:password|passcode)\b|\bverification code\b|\bsecurity code\b|\blogin code\b|\btwo factor code\b|\b2fa code\b|\bsix digits?\b|\bsix digit code\b|\bnumbers? (?:that )?(?:just )?(?:arrived|came|sent)\b|\bcode (?:that )?(?:just )?(?:arrived|came|was sent|came through)\b)`,
  },
  {
    signal: RISK_SIGNALS.PIN_SOLICITATION,
    label: 'PIN',
    target: String.raw`(?:\bpin\b|\batm pin\b|\bpersonal identification number\b)`,
  },
  {
    signal: RISK_SIGNALS.PASSWORD_SOLICITATION,
    label: 'password',
    target: String.raw`(?:\bpassword\b|\bpasscode\b|\blogin password\b|\bonline banking password\b)`,
  },
  {
    signal: RISK_SIGNALS.CVV_SOLICITATION,
    label: 'CVV',
    target:
      String.raw`(?:\bcvv\b|\bcvc\b|\bcard security code\b|\bsecurity code on (?:the )?card\b|\bthree digits? on (?:the )?back\b|\b3 digits? on (?:the )?back\b|\bsecurity digits?\b)`,
  },
]

function rx(source) {
  return new RegExp(source, 'i')
}

function evidence(turn) {
  return {
    turnId: turn.turnId,
    speaker: turn.speaker,
    originalText: turn.originalText,
    normalizedText: turn.normalizedText,
    sequence: turn.sequence,
    timestamp: turn.timestamp,
  }
}

function finding(turn, signal, severity, confidence, reason) {
  return {
    eventType: 'RISK_SIGNAL_DETECTED',
    signal,
    severity,
    confidence,
    evidence: evidence(turn),
    reason,
  }
}

function detectableSpeaker(turn) {
  return turn.speaker === 'USER' || turn.speaker === 'UNKNOWN'
}

function hasEducationalOrSafetyContext(text) {
  return [
    /\b(reading|writing|wrote|article|blog|news|story|lesson|training|teaching|teach|presentation|workshop)\b.{0,90}\b(scams?|scammers?|fraud|social engineering|otp|pin|password|cvv|safe account)\b/,
    /\b(my mother|my father|my dad|my parent|bank website|the website|policy)\b.{0,90}\b(never|do not|dont|don't|will never|should not|shouldn't)\b.{0,90}\b(share|give|tell|read|request|ask|provide)\b/,
    /\b(never|do not|dont|don't|will never|should not|shouldn't)\b.{0,60}\b(share|give|tell|read|request|ask|provide)\b.{0,80}\b(otp|pin|password|cvv|verification code)\b/,
  ].some((pattern) => pattern.test(text))
}

function hasSelfEntryContext(text) {
  return /\b(bank|banking|authenticator|mobile)\s+(app|application|website|site|portal)\b.{0,80}\b(asked|asks|prompted|told)\b.{0,40}\bme\b.{0,25}\b(enter|type|input)\b.{0,60}\b(otp|pin|password|verification code|code)\b/.test(
    text
  )
}

function hasNegatedDisclosure(text, target) {
  return rx(
    String.raw`\b(?:never|do not|dont|don't|should not|shouldn't|will never|would never)\b.{0,35}\b(?:${DISCLOSURE_ACTION}|request|ask)\b.{0,80}${target}`
  ).test(text)
}

function secretSolicitationMatch(text, target) {
  const directDisclosure = rx(String.raw`\b${DISCLOSURE_ACTION}\b.{0,70}${target}`).test(text)
  const requestedTarget = rx(String.raw`\b${REQUEST_VERB}\b.{0,90}${target}`).test(text)
  const targetThenBack = rx(
    String.raw`${target}.{0,90}\b${DISCLOSURE_ACTION}\b.{0,30}\bback\b`
  ).test(text)
  const whatIsYourSecret = rx(String.raw`\b(?:what is|what's|whats)\b.{0,25}\byour\b.{0,30}${target}`).test(
    text
  )
  const phoneDigitsBack = /\b(?:sent|send)\b.{0,45}\b(?:six digits?|numbers?|code)\b.{0,60}\b(?:phone|mobile)\b.{0,90}\b(?:read|say|tell|repeat)\b.{0,30}\bback\b/.test(
    text
  )

  return directDisclosure || requestedTarget || targetThenBack || whatIsYourSecret || phoneDigitsBack
}

function detectSecretSolicitation(turn, definition) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  if (hasEducationalOrSafetyContext(text) || hasSelfEntryContext(text)) return []
  if (hasNegatedDisclosure(text, definition.target)) return []
  if (!secretSolicitationMatch(text, definition.target)) return []

  return [
    finding(
      turn,
      definition.signal,
      SEVERITY.CRITICAL,
      CONFIDENCE.HIGH,
      `The turn reports an active request to disclose a ${definition.label}.`
    ),
  ]
}

function detectBankImpersonation(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  if (/\bbank(?:ing)?\s+(?:app|application|website|site|portal)\b/.test(text)) return []

  const matched = [
    /\b(?:someone|caller|person|he|she|they|man|woman)\b.{0,35}\b(?:claims?|claimed|claiming|says?|said|told me|pretends?|pretended)\b.{0,55}\b(?:from|with|at|representing|for)\b.{0,30}\b(?:my )?(?:bank|card issuer|fraud department)\b/,
    /\b(?:claims?|claimed|claiming)\b.{0,35}\b(?:to be|he is|she is|they are)\b.{0,45}\b(?:from|with|at|representing|for)?\b.{0,20}\b(?:my )?(?:bank|card issuer|fraud department)\b/,
    /\b(?:bank|card issuer|fraud department)\b.{0,35}\b(?:called|calling|contacted|texted|messaged)\b/,
  ].some((pattern) => pattern.test(text))

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.BANK_IMPERSONATION,
          SEVERITY.MEDIUM,
          CONFIDENCE.HIGH,
          'The turn reports a person claiming to represent a bank or financial department.'
        ),
      ]
    : []
}

function detectUrgency(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  const matched =
    /\b(?:right now|immediately|urgent|urgently|hurry|quickly|as soon as possible|time sensitive|before it is too late)\b/.test(
      text
    ) ||
    /\b(?:within|in the next)\b.{0,15}\b\d+\b.{0,15}\b(?:minutes?|hours?)\b/.test(text) ||
    (/\b(?:unless|or else)\b/.test(text) &&
      /\b(?:verify|act|respond|share|send|transfer|move|pay|do it)\b/.test(text))

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.URGENCY_PRESSURE,
          SEVERITY.MEDIUM,
          CONFIDENCE.HIGH,
          'The turn contains pressure to act quickly or face a consequence.'
        ),
      ]
    : []
}

function detectAccountSuspension(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  const matched =
    /\b(?:account|card|banking|profile)\b.{0,45}\b(?:suspend|suspended|freeze|frozen|close|closed|block|blocked|lock|locked)\b/.test(
      text
    ) ||
    /\b(?:suspend|suspended|freeze|frozen|close|closed|block|blocked|lock|locked)\b.{0,45}\b(?:account|card|banking|profile)\b/.test(
      text
    )

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT,
          SEVERITY.HIGH,
          CONFIDENCE.HIGH,
          'The turn reports a threat that an account or card will be suspended, frozen, closed, blocked, or locked.'
        ),
      ]
    : []
}

function detectSafeAccountTransfer(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  if (hasEducationalOrSafetyContext(text)) return []
  const matched =
    rx(String.raw`\b${MONEY_ACTION}\b.{0,90}\b(?:safe|secure|protected)\b.{0,25}\baccount\b`).test(
      text
    ) ||
    rx(String.raw`\b(?:safe|secure|protected)\b.{0,25}\baccount\b.{0,90}\b${MONEY_ACTION}\b`).test(
      text
    )

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER,
          SEVERITY.CRITICAL,
          CONFIDENCE.HIGH,
          'The turn reports a request to move money into a so-called safe or secure account.'
        ),
      ]
    : []
}

function detectRemoteAccess(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  const matched =
    /\b(?:install|download|open|run|set up|use)\b.{0,70}\b(?:remote access|remote support|remote control|anydesk|teamviewer|quick assist|screenconnect|logmein)\b/.test(
      text
    ) ||
    /\b(?:remote access|remote support|remote control|anydesk|teamviewer|quick assist|screenconnect|logmein)\b.{0,60}\b(?:app|application|software)\b/.test(
      text
    )

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.REMOTE_ACCESS_REQUEST,
          SEVERITY.HIGH,
          CONFIDENCE.HIGH,
          'The turn reports a request to install or use remote-access software.'
        ),
      ]
    : []
}

function detectScreenSharing(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  const matched =
    /\b(?:share|show|let .* see|turn on|enable)\b.{0,45}\b(?:my |your )?screen\b/.test(text) ||
    /\bscreen sharing\b/.test(text) ||
    /\bshare screen\b/.test(text)

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.SCREEN_SHARING_REQUEST,
          SEVERITY.HIGH,
          CONFIDENCE.HIGH,
          'The turn reports a request to share or expose the screen.'
        ),
      ]
    : []
}

function detectSecrecy(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  const matched =
    /\b(?:don't|dont|do not)\b.{0,25}\b(?:tell|contact|call|inform)\b.{0,45}\b(?:anyone|family|bank|police|authorities|spouse|partner)\b/.test(
      text
    ) ||
    /\bkeep\b.{0,35}\b(?:secret|between us|confidential)\b/.test(text) ||
    /\bhide\b.{0,35}\b(?:this|the call|the conversation|it)\b/.test(text)

  return matched
    ? [
        finding(
          turn,
          RISK_SIGNALS.SECRECY_PRESSURE,
          SEVERITY.HIGH,
          CONFIDENCE.HIGH,
          'The turn reports pressure to hide the interaction or avoid trusted parties.'
        ),
      ]
    : []
}

function detectSuspiciousMoneyMovement(turn) {
  const text = turn.normalizedText
  if (!detectableSpeaker(turn) || !text) return []
  if (hasEducationalOrSafetyContext(text)) return []

  const requestToMoveMoney = rx(
    String.raw`\b${REQUEST_VERB}\b.{0,90}\b${MONEY_ACTION}\b.{0,65}\b${MONEY_TARGET}\b`
  ).test(text)
  const imperativeMoveMoney = rx(String.raw`^\b${MONEY_ACTION}\b.{0,65}\b${MONEY_TARGET}\b`).test(text)
  const moveSavings = rx(String.raw`\b${REQUEST_VERB}\b.{0,90}\b${MONEY_ACTION}\b.{0,65}\b(?:my |your )?savings\b`).test(
    text
  )

  return requestToMoveMoney || imperativeMoveMoney || moveSavings
    ? [
        finding(
          turn,
          RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT,
          SEVERITY.HIGH,
          CONFIDENCE.HIGH,
          'The turn reports a request or instruction to move money.'
        ),
      ]
    : []
}

const DETECTORS = Object.freeze([
  detectBankImpersonation,
  detectUrgency,
  detectAccountSuspension,
  detectSafeAccountTransfer,
  detectRemoteAccess,
  detectScreenSharing,
  detectSecrecy,
  detectSuspiciousMoneyMovement,
  ...SECRET_DEFINITIONS.map((definition) => (turn) => detectSecretSolicitation(turn, definition)),
])

const LANGUAGE_CONCEPT_TO_RISK_SIGNAL = Object.freeze({
  [SECURITY_CONCEPTS.BANK_IMPERSONATION]: RISK_SIGNALS.BANK_IMPERSONATION,
  [SECURITY_CONCEPTS.OTP_SOLICITATION]: RISK_SIGNALS.OTP_SOLICITATION,
  [SECURITY_CONCEPTS.PIN_SOLICITATION]: RISK_SIGNALS.PIN_SOLICITATION,
  [SECURITY_CONCEPTS.PASSWORD_SOLICITATION]: RISK_SIGNALS.PASSWORD_SOLICITATION,
  [SECURITY_CONCEPTS.CVV_SOLICITATION]: RISK_SIGNALS.CVV_SOLICITATION,
  [SECURITY_CONCEPTS.URGENCY_PRESSURE]: RISK_SIGNALS.URGENCY_PRESSURE,
  [SECURITY_CONCEPTS.ACCOUNT_SUSPENSION_THREAT]: RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT,
  [SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER]: RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER,
  [SECURITY_CONCEPTS.REMOTE_ACCESS_REQUEST]: RISK_SIGNALS.REMOTE_ACCESS_REQUEST,
  [SECURITY_CONCEPTS.SCREEN_SHARING_REQUEST]: RISK_SIGNALS.SCREEN_SHARING_REQUEST,
  [SECURITY_CONCEPTS.SECRECY_PRESSURE]: RISK_SIGNALS.SECRECY_PRESSURE,
  [SECURITY_CONCEPTS.SUSPICIOUS_MONEY_MOVEMENT]: RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT,
})

function languageFinding(turn, concept) {
  const signal = LANGUAGE_CONCEPT_TO_RISK_SIGNAL[concept]
  if (!signal) return null
  const secret = SECRET_SOLICITATION_SIGNALS.includes(signal)
  const critical = signal === RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER || secret
  return finding(
    turn,
    signal,
    critical ? SEVERITY.CRITICAL : SEVERITY.HIGH,
    CONFIDENCE.HIGH,
    `The multilingual language layer normalized this turn to ${concept}.`
  )
}

function detectLanguageSecurityConcepts(turn) {
  if (!detectableSpeaker(turn)) return []
  const analysis = analyzeLanguageSecurity(turn.originalText || turn.normalizedText || '')
  return analysis.securityConcepts.map((concept) => languageFinding(turn, concept)).filter(Boolean)
}

function uniqueFindings(findings) {
  const seen = new Set()
  return findings.filter((finding) => {
    const key = `${finding.evidence?.turnId || ''}:${finding.signal}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function detectRiskSignals(turns) {
  const findings = []
  for (const turn of turns) {
    for (const detector of DETECTORS) findings.push(...detector(turn))
    findings.push(...detectLanguageSecurityConcepts(turn))
  }
  return uniqueFindings(findings)
}
