import assert from 'node:assert/strict'
import test from 'node:test'

import {
  ConversationSentinel,
  RISK_SIGNALS,
  SEVERITY,
  analyzeConversation,
} from './index.mjs'

function signalsFor(text) {
  return analyzeConversation([{ speaker: 'USER', text }]).findings.map((finding) => finding.signal)
}

function assertHasSignal(text, signal) {
  assert.ok(signalsFor(text).includes(signal), `${signal} was not detected for: ${text}`)
}

function assertNoSignal(text, signal) {
  assert.ok(!signalsFor(text).includes(signal), `${signal} should not be detected for: ${text}`)
}

function hasForbiddenFraudKey(value) {
  if (!value || typeof value !== 'object') return false
  return Object.keys(value).some((key) => /^(fraud|isScammer|confirmedFraud)$/i.test(key))
    || Object.values(value).some(hasForbiddenFraudKey)
}

test('detects direct OTP solicitation with evidence binding', () => {
  const result = analyzeConversation([{ speaker: 'USER', text: 'He asked me to tell him the OTP.' }])
  const finding = result.findings.find((item) => item.signal === RISK_SIGNALS.OTP_SOLICITATION)

  assert.equal(finding?.severity, SEVERITY.CRITICAL)
  assert.equal(finding?.confidence, 'HIGH')
  assert.equal(finding?.evidence.originalText, 'He asked me to tell him the OTP.')
  assert.equal(finding?.evidence.normalizedText, 'he asked me to tell him the otp')
  assert.equal(result.assessment.riskLevel, SEVERITY.CRITICAL)
  assert.equal(result.assessment.recommendedPolicy, 'IMMEDIATE_PROTECTIVE_WARNING')
  assert.equal(hasForbiddenFraudKey(result), false)
})

test('detects indirect verification-code solicitation when deterministic evidence is clear', () => {
  assertHasSignal(
    'He said he sent six digits to my phone and I should read them back.',
    RISK_SIGNALS.OTP_SOLICITATION
  )
})

test('detects PIN solicitation', () => {
  assertHasSignal('The caller said, give me your PIN.', RISK_SIGNALS.PIN_SOLICITATION)
})

test('detects CVV solicitation', () => {
  assertHasSignal('He wants the three digits on the back of my card.', RISK_SIGNALS.CVV_SOLICITATION)
})

test('detects password solicitation', () => {
  assertHasSignal("He asked, what's your password?", RISK_SIGNALS.PASSWORD_SOLICITATION)
})

test('detects bank impersonation claim', () => {
  assertHasSignal('Someone claiming to be from my bank called me.', RISK_SIGNALS.BANK_IMPERSONATION)
})

test('detects urgency pressure', () => {
  assertHasSignal('He said I have to do this right now.', RISK_SIGNALS.URGENCY_PRESSURE)
})

test('detects account suspension threat', () => {
  const result = analyzeConversation([
    { speaker: 'USER', text: 'He said my account will be suspended unless I verify it.' },
  ])
  assert.ok(result.findings.some((finding) => finding.signal === RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT))
  assert.ok(result.findings.some((finding) => finding.signal === RISK_SIGNALS.URGENCY_PRESSURE))
})

test('detects safe-account transfer', () => {
  assertHasSignal('Move the money into this safe account.', RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER)
})

test('detects remote-access request', () => {
  assertHasSignal('He told me to install AnyDesk.', RISK_SIGNALS.REMOTE_ACCESS_REQUEST)
})

test('detects screen-sharing request', () => {
  assertHasSignal('He asked me to share my screen.', RISK_SIGNALS.SCREEN_SHARING_REQUEST)
})

test('detects secrecy pressure', () => {
  assertHasSignal("He said don't tell anyone about this call.", RISK_SIGNALS.SECRECY_PRESSURE)
})

test('detects suspicious money movement', () => {
  assertHasSignal('They asked me to transfer my savings.', RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT)
})

test('aggregates multiple signals into a critical protective recommendation', () => {
  const result = analyzeConversation([
    'Someone claiming to be from my bank called me.',
    'He said my account would be suspended unless I verify it right now.',
    'He asked me to read the verification code back.',
  ])

  assert.equal(result.assessment.riskLevel, SEVERITY.CRITICAL)
  assert.equal(result.assessment.recommendedPolicy, 'IMMEDIATE_PROTECTIVE_WARNING')
  assert.deepEqual(
    [
      RISK_SIGNALS.BANK_IMPERSONATION,
      RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT,
      RISK_SIGNALS.URGENCY_PRESSURE,
      RISK_SIGNALS.OTP_SOLICITATION,
    ].every((signal) => result.assessment.signals.includes(signal)),
    true
  )
})

test('does not classify benign OTP self-entry as active solicitation', () => {
  assertNoSignal('My bank app asked me to enter the OTP myself.', RISK_SIGNALS.OTP_SOLICITATION)
})

test('does not classify educational scam discussion as active solicitation', () => {
  assertNoSignal(
    'I was reading an article about scammers asking for OTPs.',
    RISK_SIGNALS.OTP_SOLICITATION
  )
  assertNoSignal("I'm teaching my team about safe-account scams.", RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER)
})

test('does not classify safety advice mentioning PIN or password as active solicitation', () => {
  assertNoSignal('My mother told me never to share my PIN.', RISK_SIGNALS.PIN_SOLICITATION)
  assertNoSignal(
    'The bank website says employees will never request your password.',
    RISK_SIGNALS.PASSWORD_SOLICITATION
  )
})

test('handles self-corrected natural speech', () => {
  assertHasSignal(
    'He told me to test, I mean, tell him the OTP.',
    RISK_SIGNALS.OTP_SOLICITATION
  )
})

test('handles empty input', () => {
  const result = analyzeConversation([])
  assert.equal(result.findings.length, 0)
  assert.equal(result.assessment.riskLevel, SEVERITY.LOW)
  assert.equal(result.assessment.recommendedPolicy, 'CONTINUE_MONITORING')
})

test('handles malformed input without throwing', () => {
  assert.doesNotThrow(() => analyzeConversation([null, {}, { text: 123 }, { speaker: 42 }]))
  const result = analyzeConversation([null, {}, { text: 123 }, { speaker: 42 }])
  assert.equal(result.findings.length, 0)
  assert.equal(result.assessment.riskLevel, SEVERITY.LOW)
})

test('adapts finalized AssemblyAI user transcript events into stable turns', () => {
  const sentinel = new ConversationSentinel()
  const result = sentinel.ingestAssemblyAiFinalTranscript({
    type: 'transcript.user',
    item_id: 'item_test_001',
    text: 'He asked me to tell him the OTP.',
  })

  assert.equal(result.turns[0].turnId, 'item_test_001')
  assert.equal(result.turns[0].turnIdSource, 'UPSTREAM')
  assert.ok(result.findings.some((finding) => finding.signal === RISK_SIGNALS.OTP_SOLICITATION))
})
