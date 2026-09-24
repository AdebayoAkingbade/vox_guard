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

test('OTP literal is redacted downstream while preserving OTP semantics', () => {
  const result = redactSecretText('The caller wants my OTP 482193.')

  assert.equal(result.redacted, 'The caller wants my OTP [REDACTED].')
  assert.ok(result.categories.includes(SECRET_CATEGORIES.OTP))

  const analysis = analyzeConversation(result.redacted)
  assert.ok(analysis.findings.some((finding) => finding.signal === 'OTP_SOLICITATION'))
  assert.equal(JSON.stringify(analysis).includes('482193'), false)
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
