#!/usr/bin/env node

import { ACTION_TYPES } from '../firewall/index.mjs'
import { analyzeConversation } from '../risk/index.mjs'
import { createLiveSessionStore } from '../live/session-store.mjs'
import { createLatencyTracker, LATENCY_EVENTS } from '../live/latency.mjs'
import { createEarlyProtectiveMonitor, detectEarlyProtectiveSignal, redactSecretPayload, redactSecretText } from '../shield/index.mjs'
import {
  redactClientPayload,
  redactClientSecretText,
  safeDebugDetail,
} from '../../deployment/browser/voxguard-client-state.mjs'

const START = Date.parse('2026-09-24T12:00:00.000Z')

function log(label, value) {
  console.log(`${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`)
}

function secretShieldDemo() {
  const input = 'The caller is asking me to tell him the OTP that was sent to me, 482193.'
  const transfer = 'Transfer ₦15,000 to David.'
  const normalTranscript = redactClientSecretText(input)
  const events = safeDebugDetail(input)
  const serverSafeInput = redactSecretPayload(redactClientPayload({ type: 'transcript.user', text: input }))
  const redacted = redactSecretText(input)
  const warning = detectEarlyProtectiveSignal(input)
  const riskSignals = analyzeConversation(redacted.redacted).findings.map((finding) => finding.signal)
  log('RAW EPHEMERAL', JSON.stringify(input))
  log('NORMAL TRANSCRIPT', JSON.stringify(normalTranscript))
  log('EVENTS', events.includes('482193') ? '482193 PRESENT' : '482193 ABSENT')
  log('SERVER SAFE', JSON.stringify(serverSafeInput).includes('482193') ? '482193 PRESENT' : '482193 ABSENT')
  log('RISK', riskSignals.includes('OTP_SOLICITATION') ? 'OTP_SOLICITATION' : riskSignals.join(',') || 'none')
  log('EARLY PROTECTION', warning ? 'triggered' : 'not triggered')
  log('TRANSFER FALSE POSITIVE', redactClientSecretText(transfer))
}

function benignOtpDemo() {
  const input = 'I entered my OTP myself in my bank app.'
  log('BENIGN_OTP_INPUT', input)
  log('BENIGN_OTP_WARNING', detectEarlyProtectiveSignal(input)?.warning || 'none')
}

function earlyProtectionDemo() {
  let now = START
  const monitor = createEarlyProtectiveMonitor({ now: () => now })
  const partials = [
    'The caller...',
    'The caller asked...',
    'The caller asked me for...',
    'The caller asked me for my OTP...',
  ]
  for (const text of partials) {
    now += 250
    const warning = monitor.observe({ text, itemId: 'partial_1' })
    log('EARLY_PARTIAL', { text, warning: warning?.warning || 'none' })
  }
}

function correctionDemo() {
  let now = START
  let turn = 0
  let call = 0
  let nonce = 0
  const store = createLiveSessionStore({
    now: () => new Date(now).toISOString(),
    signingSecret: 'milestone7-demo-secret',
    nonceSource: () => `milestone7_nonce_${++nonce}`,
  })
  const sessionId = 'milestone7_correction'
  const say = (text) => {
    turn += 1
    now += 100
    return store.ingestTranscript(sessionId, {
      type: 'transcript.user',
      item_id: `${sessionId}_turn_${turn}`,
      text,
      timestamp: new Date(now).toISOString(),
    })
  }
  const tool = (args) => {
    call += 1
    return store.ingestIntent(sessionId, {
      type: 'tool.call',
      call_id: `${sessionId}_call_${call}`,
      name: 'voxguard_action_candidate',
      arguments: args,
    })
  }

  store.start(sessionId)
  say('Transfer five thousand naira to David.')
  tool({
    intentType: 'TRANSFER_REQUEST',
    actionType: ACTION_TYPES.TRANSFER_MONEY,
    amountMinor: 500000,
    currency: 'NGN',
    beneficiaryName: 'David',
  })
  say('No, make that fifteen thousand.')
  tool({ intentType: 'CORRECTION', correctionField: 'amount', amountMinor: 1500000, currency: 'NGN' })
  say('No, make that thirty thousand.')
  tool({ intentType: 'CORRECTION', correctionField: 'amount', amountMinor: 3000000, currency: 'NGN' })
  say('Yes, thirty thousand to David is correct.')
  const confirmed = tool({ intentType: 'CONFIRMATION', confirmation: true })

  log('CORRECTION_FINAL_AMOUNT', confirmed.snapshot.permit.scope.amountText)
  log('CORRECTION_FINAL_BENEFICIARY', confirmed.snapshot.permit.scope.beneficiaryName)
  log('CORRECTION_PERMIT_STATUS', confirmed.snapshot.permit.status)
}

function latencyDemo() {
  const tracker = createLatencyTracker()
  tracker.mark(LATENCY_EVENTS.SPEECH_STARTED, 0)
  tracker.mark(LATENCY_EVENTS.SPEECH_STOPPED, 420)
  tracker.mark(LATENCY_EVENTS.FIRST_TRANSCRIPT_DELTA, 520)
  tracker.mark(LATENCY_EVENTS.FINAL_TRANSCRIPT, 700)
  tracker.mark(LATENCY_EVENTS.POLICY_DECISION, 704)
  tracker.mark(LATENCY_EVENTS.REPLY_STARTED, 1120)
  tracker.mark(LATENCY_EVENTS.FIRST_REPLY_AUDIO, 1260)
  tracker.mark(LATENCY_EVENTS.REPLY_COMPLETED, 2200)
  log('LATENCY_METRICS', tracker.snapshot().metrics)
}

secretShieldDemo()
benignOtpDemo()
earlyProtectionDemo()
correctionDemo()
latencyDemo()
