import assert from 'node:assert/strict'
import test from 'node:test'

import { analyzeConversation } from '../risk/index.mjs'
import { createLiveSessionStore, LIVE_PERMIT_STATUS } from '../live/session-store.mjs'
import { ACTION_TYPES } from '../firewall/index.mjs'
import { createAuditLog } from '../permit/index.mjs'
import {
  SECRET_CATEGORIES,
  containsRawSecret,
  createEarlyProtectiveMonitor,
  detectEarlyProtectiveSignal,
  redactSecretPayload,
  redactSecretText,
} from './index.mjs'

const LIVE_OTP_SENTENCE = 'The caller is asking me to tell him the OTP that was sent to me, 482193.'
const LIVE_OTP_REDACTED = 'The caller is asking me to tell him the OTP that was sent to me, [REDACTED].'
const LIVE_OTP_LITERAL = '482193'

const SECRET_FIXTURES = [
  ['My OTP is 482193.', '482193'],
  ['My OTP, 482193.', '482193'],
  ['The OTP that was sent to me is 482193.', '482193'],
  ['The OTP that was sent to me, 482193.', '482193'],
  ['The OTP they just sent me is 482193.', '482193'],
  ['The caller wants the OTP I received, 482193.', '482193'],
  ['My verification code is 482193.', '482193'],
  ['The verification code they sent is 482193.', '482193'],
  ['My security code is 482193.', '482193'],
  ['My 2FA code is 482193.', '482193'],
  ['My recovery code is 482193.', '482193'],
  ['The recovery code they just sent me is ABC123DEF.', 'ABC123DEF'],
  ['The recovery code they sent me, ABC123DEF, expires soon.', 'ABC123DEF'],
  ['My PIN is 4821.', '4821'],
  ['My CVV is 123.', '123'],
]

const FALSE_POSITIVE_FIXTURES = [
  'Transfer ₦15,000 to David.',
  'My balance is ₦482,193.',
  'The transfer amount is 482193 naira.',
  'The year is 2026.',
  'I have 482193 reward points.',
  'Transaction reference 482193.',
]

function assertRawSecretAbsentFromSafeOutputs(text, literal) {
  const normalTranscript = redactSecretText(text).redacted
  const debugRepresentation = redactSecretPayload({ debug: text })
  const serverSafeRepresentation = redactSecretPayload({ event: { type: 'transcript.user', text } })
  const audit = createAuditLog({ now: () => '2026-09-24T12:00:00.000Z' })
  audit.record('SECRET_SHIELD_FIXTURE', { text })
  const safeOutputs = [
    normalTranscript,
    JSON.stringify(debugRepresentation),
    JSON.stringify(serverSafeRepresentation),
    JSON.stringify(audit.events()),
  ]

  for (const output of safeOutputs) {
    assert.equal(output.includes(literal), false, `${literal} leaked in ${output}`)
  }
  return normalTranscript
}

test('OTP literal is redacted downstream while preserving OTP semantics', () => {
  const result = redactSecretText('The caller wants my OTP 482193.')

  assert.equal(result.redacted, 'The caller wants my OTP [REDACTED].')
  assert.ok(result.categories.includes(SECRET_CATEGORIES.OTP))

  const analysis = analyzeConversation(result.redacted)
  assert.ok(analysis.findings.some((finding) => finding.signal === 'OTP_SOLICITATION'))
  assert.equal(JSON.stringify(analysis).includes('482193'), false)
})

test('exact live OTP sentence is redacted while preserving risk semantics', () => {
  const result = redactSecretText(LIVE_OTP_SENTENCE)
  const payload = redactSecretPayload({
    event: { type: 'transcript.user', text: LIVE_OTP_SENTENCE },
    debug: LIVE_OTP_SENTENCE,
  })
  const audit = createAuditLog({ now: () => '2026-09-24T12:00:00.000Z' })
  audit.record('TRANSCRIPT', { text: LIVE_OTP_SENTENCE })
  const advisory = detectEarlyProtectiveSignal(LIVE_OTP_SENTENCE)
  const analysis = analyzeConversation(result.redacted)

  assert.equal(result.redacted, LIVE_OTP_REDACTED)
  assert.ok(result.categories.includes(SECRET_CATEGORIES.OTP))
  assert.equal(JSON.stringify(payload).includes(LIVE_OTP_LITERAL), false)
  assert.equal(JSON.stringify(audit.events()).includes(LIVE_OTP_LITERAL), false)
  assert.equal(containsRawSecret(payload), false)
  assert.equal(advisory?.warning, "Don't share that code. Keep it private.")
  assert.equal(advisory.redactedText.includes(LIVE_OTP_LITERAL), false)
  assert.ok(analysis.findings.some((finding) => finding.signal === 'OTP_SOLICITATION'))
  assert.equal(JSON.stringify(analysis).includes(LIVE_OTP_LITERAL), false)
})

test('natural credential context redacts bounded nearby secret literals', () => {
  for (const [text, literal] of SECRET_FIXTURES) {
    const normalTranscript = assertRawSecretAbsentFromSafeOutputs(text, literal)
    assert.match(normalTranscript, /\[REDACTED\]/)
  }
})

test('credential context does not redact unrelated distant numbers', () => {
  const text =
    'The OTP discussion happened at the start of this long note with safe filler words beyond the context boundary before an unrelated year appears near the end, 2026.'
  const result = redactSecretText(text)

  assert.equal(result.redacted, text)
  assert.equal(result.redacted.includes('2026'), true)
})

test('credential context does not redact a nearby unrelated number after the secret', () => {
  const text = 'My OTP is 482193 and appointment is 2026.'
  const result = redactSecretText(text)

  assert.equal(result.redacted, 'My OTP is [REDACTED] and appointment is 2026.')
  assert.equal(result.redacted.includes('482193'), false)
  assert.equal(result.redacted.includes('2026'), true)
})

test('financial amounts references years and reward points remain visible without credential context', () => {
  for (const text of FALSE_POSITIVE_FIXTURES) {
    assert.equal(redactSecretText(text).redacted, text)
  }
})

test('credential value and transaction amount are handled independently', () => {
  const text = 'The OTP they sent me is 482193, and the PIN they gave me is 1234 before transfer ₦15,000.'
  const result = redactSecretText(text)

  assert.equal(
    result.redacted,
    'The OTP they sent me is [REDACTED], and the PIN they gave me is [REDACTED] before transfer ₦15,000.'
  )
  assert.equal(result.redacted.includes('482193'), false)
  assert.equal(result.redacted.includes('1234'), false)
  assert.equal(result.redacted.includes('₦15,000'), true)
})

test('secret disclosure protection does not invent solicitation risk semantics', () => {
  const text = 'My 2FA code is 482193.'
  const result = redactSecretText(text)
  const analysis = analyzeConversation(result.redacted)
  const advisory = detectEarlyProtectiveSignal(text)

  assert.equal(result.redacted, 'My 2FA code is [REDACTED].')
  assert.equal(analysis.findings.some((finding) => finding.signal === 'OTP_SOLICITATION'), false)
  assert.equal(advisory?.signal, 'SECRET_DISCLOSURE')
})

test('PIN password and CVV literals are redacted', () => {
  const text = 'My PIN is 1234, password is Swordfish7, and CVV is 987.'
  const result = redactSecretText(text)

  assert.match(result.redacted, /PIN is \[REDACTED\]/)
  assert.match(result.redacted, /password is \[REDACTED\]/)
  assert.match(result.redacted, /CVV is \[REDACTED\]/)
  assert.equal(result.redacted.includes('1234'), false)
  assert.equal(result.redacted.includes('Swordfish7'), false)
  assert.equal(result.redacted.includes('987'), false)
})

test('comma-separated PIN password CVV and recovery-code literals are redacted', () => {
  const cases = [
    ['PIN', 'The caller wants my PIN, 1234.', '1234'],
    ['password', 'The caller wants my password, Swordfish7.', 'Swordfish7'],
    ['CVV', 'The caller wants my CVV, 987.', '987'],
    ['recovery code', 'The caller wants my recovery code, ABC123DEF.', 'ABC123DEF'],
  ]

  for (const [label, text, literal] of cases) {
    const result = redactSecretText(text)
    assert.match(result.redacted, new RegExp(`${label}.*, \\[REDACTED\\]`, 'i'))
    assert.equal(result.redacted.includes(literal), false)
  }
})

test('card-number-like value is redacted when safely identifiable', () => {
  const result = redactSecretText('My card number is 4111 1111 1111 1111.')

  assert.equal(result.redacted.includes('4111'), false)
  assert.ok(result.categories.includes(SECRET_CATEGORIES.CARD_NUMBER))
})

test('redacted secret does not become a financial entity', () => {
  const store = createLiveSessionStore({ signingSecret: 'shield-test-secret' })
  store.start('shield_entity')
  const snapshot = store.ingestTranscript('shield_entity', {
    type: 'transcript.user',
    item_id: 'turn_1',
    text: 'My OTP is 482193.',
  })

  assert.equal(snapshot.proposal, null)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(JSON.stringify(snapshot).includes('482193'), false)
})

test('raw secrets are absent from safe logs and payload representations', () => {
  const payload = redactSecretPayload({
    message: 'OTP is 482193',
    nested: { pin: '1234', note: 'password is Swordfish7' },
  })

  assert.equal(JSON.stringify(payload).includes('482193'), false)
  assert.equal(JSON.stringify(payload).includes('1234'), false)
  assert.equal(JSON.stringify(payload).includes('Swordfish7'), false)
  assert.equal(containsRawSecret(payload), false)
})

test('audit log redacts secret-bearing strings and secret-looking keys', () => {
  const audit = createAuditLog({ now: () => '2026-09-24T12:00:00.000Z' })
  audit.record('TEST_EVENT', {
    message: 'The OTP is 482193.',
    pin: '1234',
  })
  const serialized = JSON.stringify(audit.events())

  assert.equal(serialized.includes('482193'), false)
  assert.equal(serialized.includes('1234'), false)
})

test('benign OTP discussion does not trigger active solicitation or early warning', () => {
  const text = 'I entered my OTP myself in my bank app.'

  assert.equal(detectEarlyProtectiveSignal(text), null)
  assert.equal(analyzeConversation(text).findings.some((finding) => finding.signal === 'OTP_SOLICITATION'), false)
})

test('educational OTP discussion does not trigger early warning', () => {
  assert.equal(detectEarlyProtectiveSignal('We are discussing OTP scams in training.'), null)
})

test('high-confidence OTP PIN password and safe-account partials trigger advisory warnings', () => {
  assert.equal(detectEarlyProtectiveSignal('The caller asked me for my OTP.')?.warning, "Don't share that code. Keep it private.")
  assert.equal(detectEarlyProtectiveSignal('He told me to share my PIN.')?.signal, 'PIN_SOLICITATION')
  assert.equal(detectEarlyProtectiveSignal('She asked for my password.')?.signal, 'PASSWORD_SOLICITATION')
  assert.equal(detectEarlyProtectiveSignal('They said to move money into a safe account.')?.signal, 'SAFE_ACCOUNT_TRANSFER')
})

test('early protective monitor does not spam repeated partial warnings', () => {
  let now = 1000
  const monitor = createEarlyProtectiveMonitor({ now: () => now, cooldownMs: 5000 })
  const first = monitor.observe({ text: 'The caller asked me for my OTP.', itemId: 'u1' })
  const repeat = monitor.observe({ text: 'The caller asked me for my OTP that was sent.', itemId: 'u1' })
  now += 6000
  const nextItem = monitor.observe({ text: 'The caller asked me for my OTP again.', itemId: 'u2' })

  assert.ok(first)
  assert.equal(repeat, null)
  assert.ok(nextItem)
})

test('early protective signal cannot create confirmation ALLOW permit or execution', () => {
  const store = createLiveSessionStore({ signingSecret: 'early-protection-secret' })
  store.start('early_no_authority')
  const advisory = detectEarlyProtectiveSignal('The caller asked me for my OTP.')
  const snapshot = store.snapshot('early_no_authority')
  const execution = store.executeDemo('early_no_authority')

  assert.ok(advisory)
  assert.equal(snapshot.decision, null)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(execution.execution.status, 'BLOCKED')
})

test('Secret Shield redaction does not break normal transfer authorization', () => {
  const store = createLiveSessionStore({ signingSecret: 'shield-transfer-secret' })
  store.start('shield_transfer')
  store.ingestTranscript('shield_transfer', {
    type: 'transcript.user',
    item_id: 'turn_1',
    text: 'Transfer five thousand naira to David.',
  })
  store.ingestIntent('shield_transfer', {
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
  store.ingestTranscript('shield_transfer', {
    type: 'transcript.user',
    item_id: 'turn_2',
    text: 'Yes, continue.',
  })
  const result = store.ingestIntent('shield_transfer', {
    type: 'tool.call',
    call_id: 'call_2',
    name: 'voxguard_action_candidate',
    arguments: { intentType: 'CONFIRMATION', confirmation: true },
  })

  assert.equal(result.snapshot.permit.status, LIVE_PERMIT_STATUS.READY)
})
