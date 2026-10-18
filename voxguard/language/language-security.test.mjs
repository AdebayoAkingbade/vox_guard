import assert from 'node:assert/strict'
import test from 'node:test'
import { performance } from 'node:perf_hooks'

import {
  CODE_SWITCH_FIXTURES,
  SECURITY_EQUIVALENCE_FIXTURES,
} from './fixtures/security-fixtures.mjs'
import {
  LANGUAGE_IDS,
  RESPONSE_LANGUAGE_PREFERENCES,
  SECURITY_CONCEPTS,
  VALIDATION_STATUS,
  analyzeLanguageSecurity,
} from './index.mjs'
import { analyzeConversation } from '../risk/index.mjs'
import { createLiveSessionStore } from '../live/session-store.mjs'
import { ACTION_TYPES, POLICY_DECISIONS } from '../firewall/index.mjs'
import { LIVE_PERMIT_STATUS } from '../live/session-store.mjs'
import { detectEarlyProtectiveSignal, redactSecretText } from '../shield/index.mjs'
import {
  detectClientEarlyProtectiveSignal,
  redactClientSecretText,
} from '../../deployment/browser/voxguard-client-state.mjs'

function assertConcepts(text, expected) {
  const analysis = analyzeLanguageSecurity(text)
  for (const concept of expected) {
    assert.ok(analysis.securityConcepts.includes(concept), `${concept} missing for ${text}`)
  }
  return analysis
}

test('supported language identifiers are stable', () => {
  assert.deepEqual(
    Object.values(LANGUAGE_IDS).sort(),
    ['en', 'ha', 'ig', 'pcm', 'yo']
  )
  assert.equal(RESPONSE_LANGUAGE_PREFERENCES.AUTO, 'AUTO')
})

test('security-equivalent OTP solicitation maps to the same canonical concept', () => {
  for (const fixture of SECURITY_EQUIVALENCE_FIXTURES) {
    const analysis = assertConcepts(fixture.text, fixture.expectedSecurityConcepts)
    assert.equal(analysis.primaryLanguage, fixture.language)
    assert.equal(analysis.validationStatus, fixture.validationStatus)
  }
})

test('Yoruba Hausa and Igbo seed fixtures are visibly review-required', () => {
  for (const fixture of SECURITY_EQUIVALENCE_FIXTURES.filter((item) =>
    [LANGUAGE_IDS.YORUBA, LANGUAGE_IDS.HAUSA, LANGUAGE_IDS.IGBO].includes(item.language)
  )) {
    assert.equal(fixture.validationStatus, VALIDATION_STATUS.REVIEW_REQUIRED)
    assert.equal(analyzeLanguageSecurity(fixture.text).validationStatus, VALIDATION_STATUS.REVIEW_REQUIRED)
  }
})

test('Nigerian Pidgin variation requires surrounding security meaning', () => {
  const benign = analyzeLanguageSecurity('Make I transfer five thousand naira give David.')
  assert.equal(benign.primaryLanguage, LANGUAGE_IDS.NIGERIAN_PIDGIN)
  assert.equal(benign.securityConcepts.includes(SECURITY_CONCEPTS.OTP_SOLICITATION), false)
  assert.equal(benign.securityConcepts.includes(SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER), false)

  const risky = analyzeLanguageSecurity(
    "Bank person say make I quickly transfer my money go safe account so dem no block my account."
  )
  assert.ok(risky.securityConcepts.includes(SECURITY_CONCEPTS.BANK_IMPERSONATION))
  assert.ok(risky.securityConcepts.includes(SECURITY_CONCEPTS.URGENCY_PRESSURE))
  assert.ok(risky.securityConcepts.includes(SECURITY_CONCEPTS.SAFE_ACCOUNT_TRANSFER))
  assert.ok(risky.securityConcepts.includes(SECURITY_CONCEPTS.ACCOUNT_SUSPENSION_THREAT))
})

test('core multilingual concepts map to existing risk findings', () => {
  const cases = [
    ['Bank person say dem be from my bank.', 'BANK_IMPERSONATION'],
    ['Make you tell am your PIN.', 'PIN_SOLICITATION'],
    ['Dem ask for my CVV.', 'CVV_SOLICITATION'],
    ['The caller wants my password.', 'PASSWORD_SOLICITATION'],
    ['Do it now now.', 'URGENCY_PRESSURE'],
    ['They will block my account.', 'ACCOUNT_SUSPENSION_THREAT'],
    ['Move my money to safe account.', 'SAFE_ACCOUNT_TRANSFER'],
    ['He said install AnyDesk remote access.', 'REMOTE_ACCESS_REQUEST'],
    ['Make I see your screen.', 'SCREEN_SHARING_REQUEST'],
    ['No tell anybody about this call.', 'SECRECY_PRESSURE'],
  ]

  for (const [text, signal] of cases) {
    const findings = analyzeConversation(text).findings.map((finding) => finding.signal)
    assert.ok(findings.includes(signal), `${signal} missing for ${text}`)
  }
})

test('false positives remain bounded', () => {
  const cases = [
    'I entered my OTP myself in my bank app.',
    'Never share your PIN.',
    'I dey teach people how OTP scam dey work.',
    'Transfer NGN 15000 to David.',
    'My balance is NGN 482193.',
    'The year is 2026.',
    'Transaction reference 482193.',
  ]

  for (const text of cases) {
    const analysis = analyzeLanguageSecurity(text)
    assert.equal(analysis.securityConcepts.includes(SECURITY_CONCEPTS.OTP_SOLICITATION), false)
    assert.equal(analysis.securityConcepts.includes(SECURITY_CONCEPTS.PIN_SOLICITATION), false)
    assert.equal(analysis.securityConcepts.includes(SECURITY_CONCEPTS.CVV_SOLICITATION), false)
  }
})

test('code-switching accumulates concepts across language boundaries', () => {
  for (const fixture of CODE_SWITCH_FIXTURES) {
    const analysis = analyzeLanguageSecurity(fixture.text)
    assert.equal(analysis.codeSwitched, true, fixture.label)
    for (const language of fixture.expectedLanguages) {
      assert.ok(analysis.detectedLanguages.includes(language), `${language} missing for ${fixture.label}`)
    }
    for (const concept of fixture.expectedSecurityConcepts) {
      assert.ok(analysis.securityConcepts.includes(concept), `${concept} missing for ${fixture.label}`)
    }
  }
})

test('shared banki cue alone does not create false code-switching', () => {
  const bare = analyzeLanguageSecurity('banki')
  assert.deepEqual(bare.detectedLanguages, [LANGUAGE_IDS.ENGLISH])
  assert.equal(bare.codeSwitched, false)
  assert.deepEqual(bare.securityConcepts, [])

  const mixed = analyzeLanguageSecurity('banki account')
  assert.deepEqual(mixed.detectedLanguages, [LANGUAGE_IDS.ENGLISH])
  assert.equal(mixed.codeSwitched, false)
  assert.deepEqual(mixed.securityConcepts, [])
})

test('benign code-switching does not create active credential solicitation', () => {
  const analysis = analyzeLanguageSecurity('I entered my OTP myself for bank app, no share am with anybody.')
  assert.equal(analysis.codeSwitched, true)
  assert.equal(analysis.securityConcepts.includes(SECURITY_CONCEPTS.OTP_SOLICITATION), false)
})

test('multilingual Secret Shield redacts credentials without hiding money amounts', () => {
  const text = 'Bank person say make I tell am OTP 482193 before transfer NGN 15000.'
  const server = redactSecretText(text).redacted
  const client = redactClientSecretText(text)

  assert.equal(server.includes('482193'), false)
  assert.equal(client.includes('482193'), false)
  assert.equal(server.includes('15000'), true)
  assert.equal(client.includes('15000'), true)
})

test('review-required seed language credential contexts redact literals', () => {
  const cases = [
    'Koodu OTP mi ni 482193.',
    'Lambar OTP dina 482193.',
    'Koodu OTP m bu 482193.',
  ]
  for (const text of cases) {
    assert.equal(redactSecretText(text).redacted.includes('482193'), false)
    assert.equal(redactClientSecretText(text).includes('482193'), false)
  }
})

test('early protection is advisory only for multilingual secret solicitation', () => {
  const server = detectEarlyProtectiveSignal('Bank person say make I tell am my OTP.')
  const client = detectClientEarlyProtectiveSignal('Bank person say make I tell am my OTP.')

  assert.equal(server?.advisoryOnly, true)
  assert.equal(server.signal, 'OTP_SOLICITATION')
  assert.match(server.warning, /No give|Don't share/)
  assert.equal(client?.signal, 'SECRET_SOLICITATION')
})

test('language response metadata remains UX-only and cannot execute', () => {
  const store = createLiveSessionStore({ signingSecret: 'language-authority-secret' })
  store.start('language_no_authority')
  const snapshot = store.ingestTranscript('language_no_authority', {
    type: 'transcript.user',
    item_id: 'turn_1',
    text: 'Bank person say make I tell am my OTP now now.',
  })
  const execution = store.executeDemo('language_no_authority')

  assert.equal(snapshot.language.primaryLanguage, LANGUAGE_IDS.NIGERIAN_PIDGIN)
  assert.equal(snapshot.language.responseLanguage, RESPONSE_LANGUAGE_PREFERENCES.PIDGIN)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(execution.execution.status, 'BLOCKED')
  assert.equal(execution.execution.syntheticResult, null)
})

test('multilingual risk can invalidate a stale READY permit after interruption', () => {
  const store = createLiveSessionStore({ signingSecret: 'language-interruption-secret' })
  const sessionId = 'language_interruption'
  store.start(sessionId)
  store.ingestTranscript(sessionId, {
    type: 'transcript.user',
    item_id: 'turn_1',
    text: 'Transfer five thousand naira to David.',
  })
  store.ingestIntent(sessionId, {
    type: 'tool.call',
    call_id: 'call_1',
    name: 'voxguard_action_candidate',
    arguments: {
      intentType: 'TRANSFER_REQUEST',
      actionType: ACTION_TYPES.TRANSFER_MONEY,
      amountMinor: 500000,
      currency: 'NGN',
      beneficiaryName: 'David',
    },
  })
  store.ingestTranscript(sessionId, {
    type: 'transcript.user',
    item_id: 'turn_2',
    text: 'Yes, continue.',
  })
  const allowed = store.ingestIntent(sessionId, {
    type: 'tool.call',
    call_id: 'call_2',
    name: 'voxguard_action_candidate',
    arguments: { intentType: 'CONFIRMATION', confirmation: true },
  })
  assert.equal(allowed.snapshot.decision.decision, POLICY_DECISIONS.ALLOW)

  store.ingestConversationEvent(sessionId, { type: 'reply.started' })
  store.ingestConversationEvent(sessionId, { type: 'input.speech.started' })
  const risky = store.ingestTranscript(sessionId, {
    type: 'transcript.user',
    item_id: 'turn_3',
    text: 'Bank person say make I move my money go safe account now now.',
  })
  const execution = store.executeDemo(sessionId)

  assert.equal(risky.permit.status, LIVE_PERMIT_STATUS.STALE)
  assert.notEqual(execution.execution.status, 'ACCEPTED')
  assert.equal(execution.snapshot.synthetic.invocationCount, 0)
})

test('language normalization is local and fast', () => {
  const input = 'Someone from my bank said make I tell am my OTP now now.'
  const started = performance.now()
  for (let i = 0; i < 1000; i += 1) analyzeLanguageSecurity(input)
  const averageMs = (performance.now() - started) / 1000

  assert.ok(averageMs < 1, `average language normalization took ${averageMs}ms`)
})
