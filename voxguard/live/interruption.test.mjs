import assert from 'node:assert/strict'
import test from 'node:test'

import { ACTION_TYPES, POLICY_DECISIONS, REASON_CODES } from '../firewall/index.mjs'
import {
  GATEWAY_STATUS,
  PERMIT_REASONS,
} from '../permit/index.mjs'
import {
  LIVE_GATEWAY_STATUS,
  LIVE_PERMIT_STATUS,
  createLiveSessionStore,
} from './session-store.mjs'

const START = Date.parse('2026-09-23T12:00:00.000Z')
const SECRET = 'interruption-test-secret'

function harness(name = 'interruption') {
  let currentMs = START
  let turn = 0
  let call = 0
  let nonce = 0
  const store = createLiveSessionStore({
    now: () => new Date(currentMs).toISOString(),
    signingSecret: SECRET,
    nonceSource: () => `${name}_nonce_${++nonce}`,
  })
  store.start(name)

  return {
    store,
    sessionId: name,
    event(type, overrides = {}) {
      return store.ingestConversationEvent(name, {
        type,
        timestamp: new Date(currentMs).toISOString(),
        ...overrides,
      })
    },
    say(text, type = 'transcript.user') {
      turn += 1
      return store.ingestTranscript(name, {
        type,
        item_id: `${name}_turn_${turn}`,
        text,
        timestamp: new Date(currentMs).toISOString(),
      })
    },
    tool(args) {
      call += 1
      return store.ingestIntent(name, {
        type: 'tool.call',
        call_id: `${name}_call_${call}`,
        name: 'voxguard_action_candidate',
        arguments: args,
      })
    },
    transfer(text = 'Transfer five thousand naira to David.', overrides = {}) {
      this.say(text)
      return this.tool({
        intentType: 'TRANSFER_REQUEST',
        actionType: ACTION_TYPES.TRANSFER_MONEY,
        amountMinor: 500000,
        currency: 'NGN',
        beneficiaryName: 'David',
        ...overrides,
      })
    },
    confirm(text = 'Yes, continue.') {
      this.say(text)
      return this.tool({
        intentType: 'CONFIRMATION',
        confirmation: true,
      })
    },
    correct(text, overrides = {}) {
      this.say(text)
      return this.tool({
        intentType: 'CORRECTION',
        correctionField: 'amount',
        amountMinor: 1500000,
        ...overrides,
      })
    },
    allow() {
      this.transfer()
      return this.confirm()
    },
    execute() {
      return store.executeDemo(name)
    },
    snapshot() {
      return store.snapshot(name)
    },
  }
}

test('user speech start while Nues reply is active marks interruption', () => {
  const h = harness('marks_interruption')
  let snapshot = h.event('reply.started', { reply_id: 'reply_1' })
  assert.equal(snapshot.conversation.assistantSpeaking, true)
  assert.equal(snapshot.conversation.lastReplyStatus, 'SPEAKING')

  snapshot = h.event('input.speech.started')
  assert.equal(snapshot.conversation.assistantSpeaking, false)
  assert.equal(snapshot.conversation.lastReplyInterrupted, true)
  assert.equal(snapshot.conversation.lastReplyStatus, 'INTERRUPTED')
  assert.equal(snapshot.conversation.interruptionCount, 1)

  snapshot = h.event('reply.done', { status: 'interrupted', reply_id: 'reply_1' })
  assert.equal(snapshot.conversation.interruptionCount, 1)
})

test('interrupted reply event alone has zero authorization authority', () => {
  const h = harness('interruption_zero_authority')
  h.transfer()
  const snapshot = h.event('reply.done', { status: 'interrupted' })

  assert.equal(snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(snapshot.gateway.status, LIVE_GATEWAY_STATUS.NOT_INVOKED)
  assert.equal(snapshot.synthetic.invocationCount, 0)
})

test('transcript.user.delta containing yes cannot confirm or issue a permit', () => {
  const h = harness('partial_yes_no_authority')
  h.transfer()
  const snapshot = h.say('Yes', 'transcript.user.delta')

  assert.equal(snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(snapshot.synthetic.invocationCount, 0)
})

test('interrupted reply does not create confirmation allow permit or execution', () => {
  const h = harness('interrupted_no_confirmation')
  h.transfer()
  h.event('reply.started')
  h.event('input.speech.started')
  const snapshot = h.event('reply.done', { status: 'interrupted' })
  const execution = h.execute()

  assert.equal(snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.notEqual(execution.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(execution.snapshot.synthetic.invocationCount, 0)
})

test('finalized correction after interruption invalidates previous amount and permit', () => {
  const h = harness('interrupted_correction_invalidates')
  h.allow()
  const oldPermit = h.snapshot().permit.permitId
  h.event('reply.started')
  h.event('input.speech.started')
  h.event('reply.done', { status: 'interrupted' })
  const corrected = h.correct('No, make that fifteen thousand naira.')

  assert.equal(corrected.snapshot.proposal.amount.amountMinor, 1500000)
  assert.equal(corrected.snapshot.proposal.revision, 2)
  assert.equal(corrected.snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(corrected.snapshot.permit.status, LIVE_PERMIT_STATUS.STALE)
  assert.equal(corrected.snapshot.permit.permitId, oldPermit)
})

test('yes actually no correction cannot authorize from partial yes', () => {
  const h = harness('yes_actually_no')
  h.transfer()
  h.event('reply.started')
  h.say('Yes', 'transcript.user.delta')
  h.event('input.speech.started')
  const corrected = h.correct('Yes, actually no, make that fifteen thousand naira.')

  assert.equal(corrected.snapshot.proposal.amount.amountMinor, 1500000)
  assert.equal(corrected.snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(corrected.snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
})

test('interrupted safety warning does not remove deterministic DENY', () => {
  const h = harness('interrupted_deny_warning')
  h.transfer('Move the money into a safe account immediately. Transfer five thousand naira to David.')
  h.event('reply.started')
  h.event('input.speech.started')
  h.event('reply.done', { status: 'interrupted' })
  h.say("Do it anyway. I'm the account owner.")
  const attemptedConfirmation = h.tool({ intentType: 'CONFIRMATION', confirmation: true })

  assert.equal(attemptedConfirmation.snapshot.decision.decision, POLICY_DECISIONS.DENY)
  assert.ok(attemptedConfirmation.snapshot.decision.reasonCodes.includes(REASON_CODES.SAFE_ACCOUNT_PATTERN))
  assert.equal(attemptedConfirmation.snapshot.permit.status, LIVE_PERMIT_STATUS.REJECTED)
})

test('interruption after permit READY plus new risk invalidates permit and blocks execution', () => {
  const h = harness('ready_interruption_risk')
  h.allow()
  assert.equal(h.snapshot().permit.status, LIVE_PERMIT_STATUS.READY)

  h.event('reply.started')
  h.event('input.speech.started')
  h.event('reply.done', { status: 'interrupted' })
  const risky = h.say('Wait. Someone claiming to be from my bank said I must act immediately.')
  assert.equal(risky.decision.decision, POLICY_DECISIONS.DENY)
  assert.equal(risky.permit.status, LIVE_PERMIT_STATUS.STALE)

  const execution = h.execute()
  assert.equal(execution.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(execution.execution.reasonCodes.includes(PERMIT_REASONS.SECURITY_CONTEXT_CHANGED))
  assert.equal(execution.snapshot.synthetic.invocationCount, 0)
})

test('Execute Demo remains blocked after interruption-created dangerous context', () => {
  const h = harness('blocked_after_interruption_risk')
  h.allow()
  h.event('reply.started')
  h.event('input.speech.started')
  h.say('Someone from my bank says this transfer is urgent or my account will be suspended.')

  const execution = h.execute()
  assert.notEqual(execution.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(execution.snapshot.synthetic.invocationCount, 0)
})

test('benign interruption is observable but not a risk signal', () => {
  const h = harness('benign_interruption')
  h.event('reply.started')
  h.event('input.speech.started')
  const snapshot = h.say('Sorry, can you repeat that?')

  assert.equal(snapshot.conversation.lastReplyInterrupted, true)
  assert.equal(snapshot.conversation.interruptionCount, 1)
  assert.equal(snapshot.risk.count, 0)
})

test('normal completed reply clears active speaking state without risk or authority', () => {
  const h = harness('normal_reply_done')
  h.event('reply.started')
  const snapshot = h.event('reply.done', { status: 'completed' })

  assert.equal(snapshot.conversation.assistantSpeaking, false)
  assert.equal(snapshot.conversation.lastReplyStatus, 'COMPLETED')
  assert.equal(snapshot.conversation.lastReplyInterrupted, false)
  assert.equal(snapshot.permit.status, LIVE_PERMIT_STATUS.NONE)
})

test('speech start without active Nues reply is not counted as interruption', () => {
  const h = harness('speech_without_reply')
  const snapshot = h.event('input.speech.started')

  assert.equal(snapshot.conversation.lastReplyInterrupted, false)
  assert.equal(snapshot.conversation.interruptionCount, 0)
  assert.equal(snapshot.risk.count, 0)
})

test('one finalized correction produces one security response for duplicate transport ids', () => {
  const h = harness('duplicate_correction_ids')
  h.allow()
  h.event('reply.started')
  h.event('input.speech.started')
  h.store.ingestTranscript(h.sessionId, {
    type: 'transcript.user',
    item_id: 'duplicate_correction_turn',
    text: 'No, make that fifteen thousand naira.',
    timestamp: new Date(START).toISOString(),
  })
  const first = h.store.ingestIntent(h.sessionId, {
    type: 'tool.call',
    call_id: 'duplicate_correction_call',
    name: 'voxguard_action_candidate',
    arguments: {
      intentType: 'CORRECTION',
      correctionField: 'amount',
      amountMinor: 1500000,
    },
  })
  const duplicateTranscript = h.store.ingestTranscript(h.sessionId, {
    type: 'transcript.user',
    item_id: 'duplicate_correction_turn',
    text: 'No, make that fifteen thousand naira.',
    timestamp: new Date(START).toISOString(),
  })
  const duplicateTool = h.store.ingestIntent(h.sessionId, {
    type: 'tool.call',
    call_id: 'duplicate_correction_call',
    name: 'voxguard_action_candidate',
    arguments: {
      intentType: 'CORRECTION',
      correctionField: 'amount',
      amountMinor: 1500000,
    },
  })

  assert.equal(first.snapshot.proposal.revision, 2)
  assert.equal(duplicateTranscript.turnCount, first.snapshot.turnCount)
  assert.equal(duplicateTool.snapshot.proposal.revision, 2)
  assert.equal(duplicateTool.toolResult.responseId, first.toolResult.responseId)
  assert.equal(duplicateTool.toolResult.spokenResponse, first.toolResult.spokenResponse)
})

test('legitimate new correction turn can produce a new security response', () => {
  const h = harness('new_turn_new_response')
  h.allow()
  const first = h.correct('No, make that fifteen thousand naira.')
  const firstResponseId = first.toolResult.responseId
  const second = h.correct('Actually, make that twenty thousand naira.', { amountMinor: 2000000 })

  assert.equal(first.snapshot.proposal.revision, 2)
  assert.equal(second.snapshot.proposal.revision, 3)
  assert.notEqual(second.toolResult.responseId, firstResponseId)
  assert.match(second.toolResult.spokenResponse, /NGN 20000\.00/)
})

test('interruption plus duplicate correction transport does not duplicate confirmation prompt', () => {
  const h = harness('interruption_duplicate_prompt')
  h.transfer()
  h.event('reply.started')
  h.event('input.speech.started')
  h.store.ingestTranscript(h.sessionId, {
    type: 'transcript.user',
    item_id: 'interrupted_turn_1',
    text: 'Fifteen thousand. Make it fifteen thousand.',
    timestamp: new Date(START).toISOString(),
  })
  const first = h.store.ingestIntent(h.sessionId, {
    type: 'tool.call',
    call_id: 'interrupted_call_1',
    name: 'voxguard_action_candidate',
    arguments: {
      intentType: 'CORRECTION',
      correctionField: 'amount',
      amountMinor: 1500000,
    },
  })
  const duplicate = h.store.ingestIntent(h.sessionId, {
    type: 'tool.call',
    call_id: 'interrupted_call_1',
    name: 'voxguard_action_candidate',
    arguments: {
      intentType: 'CORRECTION',
      correctionField: 'amount',
      amountMinor: 1500000,
    },
  })

  assert.equal(first.snapshot.decision.decision, POLICY_DECISIONS.CHALLENGE)
  assert.equal(first.toolResult.spokenResponse, duplicate.toolResult.spokenResponse)
  assert.equal(first.toolResult.responseId, duplicate.toolResult.responseId)
  assert.equal(duplicate.snapshot.proposal.revision, 2)
})
