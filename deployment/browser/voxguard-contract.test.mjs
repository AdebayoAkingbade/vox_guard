import assert from 'node:assert/strict'
import test from 'node:test'

import { ACTION_TYPES } from '../../voxguard/firewall/index.mjs'
import {
  GATEWAY_STATUS,
  PERMIT_REASONS,
  SYNTHETIC_TRANSFER_STATUS,
} from '../../voxguard/permit/index.mjs'
import {
  DEFAULT_PERMIT_TTL_MS,
  LIVE_EXECUTION_REASONS,
  LIVE_GATEWAY_STATUS,
  LIVE_PERMIT_STATUS,
  createLiveSessionStore,
} from '../../voxguard/live/session-store.mjs'
import { VOXGUARD_ACTION_TOOL_NAME } from '../../voxguard/live/intent-tool.mjs'
import { agentIdKey, readAgent } from '../../lib.mjs'
import {
  buildAssemblyAIInitialSessionUpdate,
  buildAssemblyAIToolSessionUpdate,
  CLIENT_EXECUTION_REASONS,
  createAssemblyAISessionStartupState,
  createClientEarlyProtectiveMonitor,
  createClientLatencyTracker,
  createToolResultTracker,
  deactivateVoxGuardSnapshot,
  detectClientEarlyProtectiveSignal,
  describeAssemblyAISessionUpdate,
  deriveVoxGuardExecutionDisplay,
  deriveVoxGuardSecurityRenderState,
  formatToolTelemetry,
  formatAssemblyAISessionError,
  isNonRecoverableAssemblyAIStartupError,
  makeVoxGuardBlockedExecution,
  redactClientPayload,
  redactClientSecretText,
  redactAssemblyAIErrorText,
  safeDebugDetail,
  shouldRenderTranscriptLine,
} from './voxguard-client-state.mjs'
import { handleVoxGuardPost } from './voxguard-http.mjs'

const START = Date.parse('2026-09-23T12:00:00.000Z')
const SECRET = 'browser-contract-secret'
const LIVE_OTP_SENTENCE = 'The caller is asking me to tell him the OTP that was sent to me, 482193.'
const LIVE_OTP_REDACTED = 'The caller is asking me to tell him the OTP that was sent to me, [REDACTED].'
const LIVE_OTP_LITERAL = '482193'
const CLIENT_SECRET_FIXTURES = [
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
const CLIENT_FALSE_POSITIVES = [
  'Transfer ₦15,000 to David.',
  'My balance is ₦482,193.',
  'The transfer amount is 482193 naira.',
  'The year is 2026.',
  'I have 482193 reward points.',
  'Transaction reference 482193.',
]

function harness(name = 'browser_contract', options = {}) {
  let currentMs = START
  let turn = 0
  let call = 0
  let nonce = 0
  const logs = []
  const store = createLiveSessionStore({
    now: () => new Date(currentMs).toISOString(),
    signingSecret: SECRET,
    permitTtlMs: options.permitTtlMs ?? 30_000,
    nonceSource: () => `${name}_nonce_${++nonce}`,
  })
  const logger = { log: (line) => logs.push(line) }

  function post(pathname, body = {}) {
    return handleVoxGuardPost({
      pathname,
      body,
      sessions: store,
      logger,
    })
  }

  const start = post('/voxguard/session/start', { sessionId: name }).body.snapshot

  return {
    logs,
    store,
    sessionId: name,
    startSnapshot: start,
    post,
    say(text, type = 'transcript.user') {
      turn += 1
      return post('/voxguard/turn', {
        sessionId: name,
        event: {
          type,
          item_id: `${name}_turn_${turn}`,
          text,
          timestamp: new Date(currentMs).toISOString(),
        },
      }).body.snapshot
    },
    intent(args) {
      call += 1
      return post('/voxguard/intent', {
        sessionId: name,
        toolCall: {
          type: 'tool.call',
          call_id: `${name}_call_${call}`,
          name: 'voxguard_action_candidate',
          arguments: args,
        },
      }).body
    },
    transfer() {
      this.say('Transfer five thousand naira to David.')
      return this.intent({
        intentType: 'TRANSFER_REQUEST',
        actionType: ACTION_TYPES.TRANSFER_MONEY,
        amountMinor: 500000,
        currency: 'NGN',
        beneficiaryName: 'David',
      })
    },
    allow() {
      this.transfer()
      this.say('Yes, continue.')
      return this.intent({
        intentType: 'CONFIRMATION',
        confirmation: true,
      })
    },
    execute(extraBody = {}) {
      return post('/voxguard/session/execute-demo', {
        sessionId: name,
        ...extraBody,
      }).body
    },
    voiceEnd() {
      return post('/voxguard/session/voice-end', { sessionId: name }).body.snapshot
    },
    cancel() {
      return post('/voxguard/session/cancel', { sessionId: name }).body.snapshot
    },
    advance(ms) {
      currentMs += ms
    },
  }
}

test('browser execute request reaches server route, gateway, synthetic bank, and render state', () => {
  const h = harness('browser_success')
  const ready = h.allow().snapshot
  assert.equal(ready.permit.status, LIVE_PERMIT_STATUS.READY)
  assert.equal(ready.session.id, h.sessionId)
  assert.equal(h.store.has(h.sessionId), true)

  const result = h.execute()
  assert.equal(result.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.snapshot.permit.status, LIVE_PERMIT_STATUS.CONSUMED)
  assert.equal(result.snapshot.gateway.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.snapshot.synthetic.status, SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED)
  assert.equal(result.snapshot.synthetic.realMoneyMoved, false)
  assert.equal(result.snapshot.audit.gatewayAccepted, 1)

  const render = deriveVoxGuardSecurityRenderState(result.snapshot, result.execution)
  assert.equal(render.executeDisabled, true)
  assert.equal(render.execution.message, 'Synthetic demo executed. No real money moved.')
  assert.equal(JSON.stringify(result.snapshot).includes('signature'), false)
  assert.equal(JSON.stringify(result.snapshot).includes('nonce'), false)
  assert.match(h.logs.join('\n'), /VoxGuard execute-demo: ACCEPTED/)
})

test('server start returns the opaque session id that locates server state', () => {
  const h = harness('browser_session_reference')

  assert.equal(h.startSnapshot.session.id, h.sessionId)
  assert.equal(h.startSnapshot.session.active, true)
  assert.equal(h.store.has(h.sessionId), true)
})

test('transcript processing and execute route use the same explicit session', () => {
  const h = harness('same_session_contract')
  const challenge = h.transfer().snapshot
  const ready = h.allow().snapshot
  const executed = h.execute()

  assert.equal(challenge.session.id, h.sessionId)
  assert.equal(ready.session.id, h.sessionId)
  assert.equal(executed.execution.sessionId, h.sessionId)
  assert.equal(executed.execution.status, GATEWAY_STATUS.ACCEPTED)
})

test('normal reply completion does not destroy security session or READY permit', () => {
  const h = harness('reply_done_keeps_session')
  h.allow()
  const handled = h.post('/voxguard/conversation-event', {
    sessionId: h.sessionId,
    event: { type: 'reply.done', status: 'completed', timestamp: new Date(START).toISOString() },
  }).body.snapshot

  assert.equal(handled.session.active, true)
  assert.equal(handled.permit.status, LIVE_PERMIT_STATUS.READY)
  assert.equal(h.store.has(h.sessionId), true)
})

test('voice end closes transport but preserves fresh READY capability', () => {
  const h = harness('voice_end_preserves_ready')
  const ready = h.allow().snapshot
  const ended = h.voiceEnd()

  assert.equal(ready.voice.status, 'ACTIVE')
  assert.equal(ended.voice.status, 'ENDED')
  assert.equal(ended.voice.active, false)
  assert.equal(ended.session.id, h.sessionId)
  assert.equal(ended.session.active, true)
  assert.equal(ended.decision.decision, 'ALLOW')
  assert.equal(ended.permit.status, LIVE_PERMIT_STATUS.READY)
  assert.equal(ended.permit.scope.amountText, 'NGN 5000.00')
  assert.equal(ended.permit.scope.beneficiaryName, 'David Okafor')
  assert.equal(ended.gateway.status, LIVE_GATEWAY_STATUS.NOT_INVOKED)
  assert.equal(h.store.has(h.sessionId), true)

  const render = deriveVoxGuardSecurityRenderState(ended)
  assert.equal(render.executeDisabled, false)
})

test('post-call Execute Demo uses retained browser session reference and consumes permit', () => {
  const h = harness('post_call_execute')
  h.allow()
  const ended = h.voiceEnd()
  const result = h.execute()

  assert.equal(ended.session.id, h.sessionId)
  assert.equal(result.execution.sessionId, h.sessionId)
  assert.equal(result.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.snapshot.voice.status, 'ENDED')
  assert.equal(result.snapshot.permit.status, LIVE_PERMIT_STATUS.CONSUMED)
  assert.equal(result.snapshot.gateway.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.snapshot.synthetic.status, SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED)
  assert.equal(result.snapshot.synthetic.realMoneyMoved, false)
})

test('post-call replay still rejects without invoking synthetic bank twice', () => {
  const h = harness('post_call_replay')
  h.allow()
  h.voiceEnd()
  const first = h.execute()
  const replay = h.execute()

  assert.equal(first.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(replay.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(replay.execution.reasonCodes.includes(PERMIT_REASONS.PERMIT_ALREADY_USED))
  assert.equal(replay.snapshot.synthetic.invocationCount, 1)
})

test('expired post-call permit rejects, disables Execute Demo, and can be cleaned up', () => {
  const h = harness('post_call_expiry', { permitTtlMs: 1000 })
  h.allow()
  h.voiceEnd()
  h.advance(1001)
  const result = h.execute()

  assert.equal(result.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(result.execution.reasonCodes.includes(PERMIT_REASONS.PERMIT_EXPIRED))
  assert.equal(result.snapshot.permit.status, LIVE_PERMIT_STATUS.EXPIRED)
  assert.equal(result.snapshot.synthetic.invocationCount, 0)
  assert.equal(deriveVoxGuardSecurityRenderState(result.snapshot, result.execution).executeDisabled, true)

  assert.deepEqual(h.store.cleanupExpired(), [h.sessionId])
  assert.equal(h.store.has(h.sessionId), false)
})

test('explicit security-session cancellation revokes permit immediately', () => {
  const h = harness('explicit_cancel')
  h.allow()
  const cancelled = h.cancel()

  assert.equal(cancelled.voice.status, 'CLOSED')
  assert.equal(cancelled.session.active, false)
  assert.equal(cancelled.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(cancelled.permit.ready, false)
  assert.equal(cancelled.gateway.status, LIVE_GATEWAY_STATUS.BLOCKED)
  assert.ok(cancelled.gateway.reasonCodes.includes(LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION))
  assert.equal(h.store.has(h.sessionId), false)
})

test('call cleanup invalidates UI readiness and removes server session', () => {
  const h = harness('cleanup_invalidates_ready')
  h.allow()
  const ended = h.post('/voxguard/session/end', { sessionId: h.sessionId }).body.snapshot

  assert.equal(ended.session.active, false)
  assert.equal(ended.permit.ready, false)
  assert.equal(ended.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(h.store.has(h.sessionId), false)

  const render = deriveVoxGuardSecurityRenderState(ended)
  assert.equal(render.executeDisabled, true)
  assert.equal(render.permitReady, false)
})

test('stale READY snapshot is deactivated when browser loses session reference', () => {
  const h = harness('stale_ready_deactivated')
  const ready = h.allow().snapshot
  const inactive = deactivateVoxGuardSnapshot(ready, [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION])

  assert.equal(ready.permit.ready, true)
  assert.equal(inactive.session.active, false)
  assert.equal(inactive.permit.ready, false)
  assert.equal(inactive.permit.status, LIVE_PERMIT_STATUS.NONE)
  assert.equal(deriveVoxGuardSecurityRenderState(inactive).executeDisabled, true)
})

test('transcript and intent routes do not create replacement sessions', () => {
  const store = createLiveSessionStore({ now: () => new Date(START).toISOString(), signingSecret: SECRET })
  const transcript = store.ingestTranscript('missing_live_session', {
    type: 'transcript.user',
    item_id: 'missing_turn_1',
    text: 'Transfer five thousand naira to David.',
  })
  const intent = store.ingestIntent('missing_live_session', {
    type: 'tool.call',
    call_id: 'missing_call_1',
    name: 'voxguard_action_candidate',
    arguments: { intentType: 'CONFIRMATION', confirmation: true },
  })

  assert.equal(store.has('missing_live_session'), false)
  assert.equal(transcript.session.active, false)
  assert.equal(intent.snapshot.session.active, false)
  assert.equal(intent.toolResult.decision, 'DENY')
  assert.deepEqual(intent.toolResult.reasonCodes, [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION])
})

test('browser execution failure response is visible for no permit', () => {
  const h = harness('browser_no_permit')
  const result = h.execute()
  assert.equal(result.execution.status, LIVE_GATEWAY_STATUS.BLOCKED)
  assert.ok(result.execution.reasonCodes.includes(LIVE_EXECUTION_REASONS.NO_ACTIVE_PROPOSAL))

  const render = deriveVoxGuardSecurityRenderState(result.snapshot, result.execution)
  assert.equal(render.executeDisabled, true)
  assert.equal(render.execution.status, LIVE_GATEWAY_STATUS.BLOCKED)
  assert.ok(render.execution.reasonCodes.includes(LIVE_EXECUTION_REASONS.NO_ACTIVE_PROPOSAL))
  assert.match(render.execution.message, /NO_ACTIVE_PROPOSAL/)
})

test('expired permit produces visible safe rejection state', () => {
  const h = harness('browser_expired', { permitTtlMs: 1000 })
  h.allow()
  h.advance(1001)

  const result = h.execute()
  assert.equal(result.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(result.execution.reasonCodes.includes(PERMIT_REASONS.PERMIT_EXPIRED))
  assert.equal(result.snapshot.permit.status, LIVE_PERMIT_STATUS.EXPIRED)
  assert.equal(result.snapshot.synthetic.invocationCount, 0)

  const render = deriveVoxGuardSecurityRenderState(result.snapshot, result.execution)
  assert.equal(render.executeDisabled, true)
  assert.equal(render.execution.status, GATEWAY_STATUS.REJECTED)
  assert.match(render.execution.message, /PERMIT_EXPIRED/)
})

test('fresh confirmation after expiry creates new permit and resets current gateway state', () => {
  const h = harness('refresh_after_expiry', { permitTtlMs: 1000 })
  const oldReady = h.allow().snapshot
  h.advance(1001)
  const expired = h.execute()
  assert.equal(expired.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(expired.execution.reasonCodes.includes(PERMIT_REASONS.PERMIT_EXPIRED))
  assert.equal(expired.snapshot.audit.gatewayRejected, 1)

  h.say('Yes, I still confirm that exact transfer.')
  const refreshed = h.intent({ intentType: 'CONFIRMATION', confirmation: true }).snapshot

  assert.equal(refreshed.permit.status, LIVE_PERMIT_STATUS.READY)
  assert.notEqual(refreshed.permit.permitId, oldReady.permit.permitId)
  assert.notEqual(refreshed.permit.expiresAt, oldReady.permit.expiresAt)
  assert.equal(refreshed.gateway.status, LIVE_GATEWAY_STATUS.NOT_INVOKED)
  assert.deepEqual(refreshed.gateway.reasonCodes, [])
  assert.equal(refreshed.synthetic.status, 'NONE')
  assert.equal(refreshed.audit.gatewayRejected, 1)
})

test('default live permit TTL is a short demo window', () => {
  assert.equal(DEFAULT_PERMIT_TTL_MS, 120_000)
})

test('missing browser session id is rendered instead of silently returning', () => {
  const h = harness('browser_missing_session')
  const ready = h.allow().snapshot
  const execution = makeVoxGuardBlockedExecution(
    [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION],
    'Execution request failed.'
  )

  const render = deriveVoxGuardSecurityRenderState(ready, execution)
  assert.equal(render.executeDisabled, true)
  assert.equal(render.execution.status, LIVE_GATEWAY_STATUS.BLOCKED)
  assert.deepEqual(render.execution.reasonCodes, [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION])
  assert.equal(render.execution.message, 'Execution request failed.')
})

test('execute route ignores browser-supplied amount beneficiary and arbitrary permit', () => {
  const h = harness('browser_payload_ignored')
  h.allow()
  const result = h.execute({
    amountMinor: 9900000,
    beneficiaryName: 'Adebayo',
    beneficiaryId: 'demo_beneficiary_002',
    approved: true,
    policyOverride: 'ALLOW',
    permit: {
      payload: { permitId: 'permit_fake' },
      signature: 'hmac_sha256_fake',
    },
  })

  assert.equal(result.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.execution.syntheticResult.amountMinor, 500000)
  assert.equal(result.execution.syntheticResult.beneficiaryId, 'demo_beneficiary_001')
})

test('second browser click cannot execute twice and remains visible', () => {
  const h = harness('browser_second_click')
  h.allow()
  const first = h.execute()
  const replay = h.execute()

  assert.equal(first.execution.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(replay.execution.status, GATEWAY_STATUS.REJECTED)
  assert.ok(replay.execution.reasonCodes.includes(PERMIT_REASONS.PERMIT_ALREADY_USED))
  assert.equal(replay.snapshot.synthetic.invocationCount, 1)

  const display = deriveVoxGuardExecutionDisplay(replay.execution)
  assert.equal(display.disableExecute, true)
  assert.match(display.message, /PERMIT_ALREADY_USED/)
})

test('tool result tracker suppresses duplicate call id but allows new calls', () => {
  const tracker = createToolResultTracker()

  assert.equal(tracker.canQueue('call_1'), true)
  tracker.markQueued('call_1')
  assert.equal(tracker.canQueue('call_1'), false)
  tracker.markSent('call_1')
  assert.equal(tracker.canQueue('call_1'), false)
  assert.equal(tracker.canQueue('call_2'), true)
  tracker.reset()
  assert.equal(tracker.canQueue('call_1'), true)
})

test('route fails closed for unknown session and client render can surface it', () => {
  const store = createLiveSessionStore({ now: () => new Date(START).toISOString(), signingSecret: SECRET })
  const handled = handleVoxGuardPost({
    pathname: '/voxguard/session/execute-demo',
    body: { sessionId: 'missing_session' },
    sessions: store,
    logger: { log() {} },
  })

  assert.equal(handled.status, 200)
  assert.equal(handled.body.snapshot, null)
  assert.equal(handled.body.execution.status, LIVE_GATEWAY_STATUS.BLOCKED)
  assert.deepEqual(handled.body.execution.reasonCodes, [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION])

  const render = deriveVoxGuardSecurityRenderState(null, handled.body.execution)
  assert.equal(render.executeDisabled, true)
  assert.ok(render.execution.reasonCodes.includes(LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION))
}
)

test('Nues user-facing config is local while VoxGuard internal identifiers remain stable', () => {
  const agent = readAgent('voxguard')

  assert.equal(agent.name, 'Nues')
  assert.equal(agent.greeting, 'Nues here. Tell me what the caller is asking you to do.')
  assert.equal(agentIdKey('voxguard'), 'AGENT_ID_VOXGUARD')
  assert.equal(VOXGUARD_ACTION_TOOL_NAME, 'voxguard_action_candidate')
})

test('VoxGuard agent config does not add unsupported live language codes', () => {
  const agent = readAgent('voxguard')
  const input = agent.input || {}
  const unsupported = ['yo', 'ha', 'ig', 'pidgin', 'pcm', 'ng']

  assert.equal('language_codes' in input, false)
  assert.equal('transcription_mode' in input, false)
  assert.equal(typeof input.transcription_prompt, 'string')
  assert.ok(input.transcription_prompt.includes('Nigerian Pidgin'))
  assert.ok(input.transcription_prompt.includes('code-switching'))
  assert.deepEqual(
    (input.language_codes || []).filter((code) => unsupported.includes(String(code).toLowerCase())),
    []
  )
})

test('initial AssemblyAI agent-backed session.update uses only agent_id', () => {
  const frame = buildAssemblyAIInitialSessionUpdate({
    id: 'agent_existing_voxguard',
    name: 'Nues',
    greeting: 'Nues here. Tell me what the caller is asking you to do.',
    system_prompt: 'local draft prompt',
    voice: { voice_id: 'anna' },
    input: { turn_detection: { type: 'server_vad' } },
    tools: [{ name: 'not_sent_in_initial_agent_backed_update' }],
  })

  assert.deepEqual(frame, {
    type: 'session.update',
    session: { agent_id: 'agent_existing_voxguard' },
  })
  assert.equal('greeting' in frame.session, false)
  assert.equal('system_prompt' in frame.session, false)
  assert.equal('tools' in frame.session, false)
  assert.equal(describeAssemblyAISessionUpdate(frame), 'agent_existing_voxguard')
})

test('startup state sends one initial session.update and blocks audio before ready', () => {
  const startup = createAssemblyAISessionStartupState()
  const first = startup.buildInitialUpdate({ id: 'agent_existing_voxguard' })
  const duplicate = startup.buildInitialUpdate({ id: 'agent_existing_voxguard' })

  assert.deepEqual(first, {
    type: 'session.update',
    session: { agent_id: 'agent_existing_voxguard' },
  })
  assert.equal(duplicate, null)
  assert.equal(startup.initialSessionUpdateSent, true)
  assert.equal(startup.sessionReady, false)
  assert.equal(startup.canSendAudio(1), false)
})

test('session.ready enables normal audio flow and preserves voice/security session handoff', () => {
  const startup = createAssemblyAISessionStartupState()
  startup.buildInitialUpdate({ id: 'agent_existing_voxguard' })

  assert.equal(startup.markReady('assembly_session_123'), true)
  assert.equal(startup.sessionReady, true)
  assert.equal(startup.sessionId, 'assembly_session_123')
  assert.equal(startup.canSendAudio(1), true)
  assert.equal(startup.canSendAudio(0), false)

  const h = harness('assembly_session_123')
  const ready = h.allow().snapshot
  const executed = h.execute()

  assert.equal(ready.session.id, 'assembly_session_123')
  assert.equal(ready.permit.status, LIVE_PERMIT_STATUS.READY)
  assert.equal(executed.execution.status, GATEWAY_STATUS.ACCEPTED)
})

test('invalid_value startup error is surfaced safely and treated as terminal before ready', () => {
  const startup = createAssemblyAISessionStartupState()
  startup.buildInitialUpdate({ id: 'agent_existing_voxguard' })
  const error = {
    type: 'session.error',
    code: 'invalid_value',
    message: 'invalid_value: agent-backed session.update does not accept greeting; token=secret-token',
  }

  const handled = startup.handleSessionError(error)

  assert.equal(handled.terminal, true)
  assert.equal(
    handled.detail,
    'invalid_value: invalid_value: agent-backed session.update does not accept greeting; token=<redacted>'
  )
  assert.equal(startup.terminalError, true)
  assert.equal(startup.canSendAudio(1), false)
  assert.equal(startup.buildInitialUpdate({ id: 'agent_existing_voxguard' }), null)
  assert.equal(isNonRecoverableAssemblyAIStartupError(error, false), true)
  assert.equal(isNonRecoverableAssemblyAIStartupError(error, true), false)
})

test('AssemblyAI error formatting redacts tokens and keeps safe complete code/message', () => {
  const formatted = formatAssemblyAISessionError({
    type: 'session.error',
    code: 'invalid_value',
    message: 'invalid_value: agent field malformed; Authorization: Bearer abc.def.ghi',
  })

  assert.equal(formatted, 'invalid_value: invalid_value: agent field malformed; Authorization: Bearer <redacted>')
  assert.equal(redactAssemblyAIErrorText('api_key=sk-test-value'), 'api_key=<redacted>')
})

test('tool session.update remains separate from the initial agent-backed update', () => {
  const tool = { name: 'voxguard_action_candidate', description: 'trusted local candidate parser' }
  const frame = buildAssemblyAIToolSessionUpdate(tool)

  assert.deepEqual(frame, {
    type: 'session.update',
    session: { tools: [tool] },
  })
  assert.equal('agent_id' in frame.session, false)
})

test('normal transcript renders only user and Nues speech, not tool JSON', () => {
  assert.equal(shouldRenderTranscriptLine('you'), true)
  assert.equal(shouldRenderTranscriptLine('agent'), true)
  assert.equal(shouldRenderTranscriptLine('tool'), false)
})

test('tool telemetry remains available in debug form with redaction', () => {
  const detail = formatToolTelemetry('voxguard_action_candidate', {
    intentType: 'TRANSFER_REQUEST',
    amountMinor: 500000,
    beneficiaryName: 'David',
    otp: '482193',
  })

  assert.match(detail, /voxguard_action_candidate/)
  assert.match(detail, /amountMinor/)
  assert.match(detail, /beneficiaryName/)
  assert.equal(detail.includes('482193'), false)
})

test('client transcript and debug redaction hide sensitive literals', () => {
  const text = redactClientSecretText('My OTP is 482193 and password is Swordfish7.')
  const payload = redactClientPayload({ text: 'CVV is 987', nested: { pin: '1234' } })

  assert.equal(text.includes('482193'), false)
  assert.equal(text.includes('Swordfish7'), false)
  assert.equal(JSON.stringify(payload).includes('987'), false)
  assert.equal(JSON.stringify(payload).includes('1234'), false)
})

test('exact live OTP sentence is redacted for transcript debug and server-safe payloads', () => {
  const rendered = redactClientSecretText(LIVE_OTP_SENTENCE)
  const debug = safeDebugDetail(LIVE_OTP_SENTENCE)
  const payload = redactClientPayload({
    sessionId: 'browser_live_secret',
    event: { type: 'transcript.user', text: LIVE_OTP_SENTENCE },
  })
  const advisory = detectClientEarlyProtectiveSignal(LIVE_OTP_SENTENCE)
  const h = harness('browser_live_secret')
  const snapshot = h.say(LIVE_OTP_SENTENCE)
  const serializedSnapshot = JSON.stringify(snapshot)

  assert.equal(rendered, LIVE_OTP_REDACTED)
  assert.match(rendered, /OTP/)
  assert.match(rendered, /\[REDACTED\]/)
  assert.equal(rendered.includes(LIVE_OTP_LITERAL), false)
  assert.equal(debug.includes(LIVE_OTP_LITERAL), false)
  assert.equal(JSON.stringify(payload).includes(LIVE_OTP_LITERAL), false)
  assert.equal(serializedSnapshot.includes(LIVE_OTP_LITERAL), false)
  assert.ok(snapshot.risk.signals.includes('OTP_SOLICITATION'))
  assert.equal(advisory?.warning, "Don't share that code. Keep it private.")
  assert.equal(advisory.redactedText.includes(LIVE_OTP_LITERAL), false)
})

test('streaming user deltas never render recognized OTP literals', () => {
  const deltas = [
    'The caller is asking',
    'The caller is asking me',
    'The caller is asking me to tell him',
    'The caller is asking me to tell him the OTP',
    'The caller is asking me to tell him the OTP that was sent',
    'The caller is asking me to tell him the OTP that was sent to me',
    'The caller is asking me to tell him the OTP that was sent to me, 482',
    LIVE_OTP_SENTENCE,
  ]

  for (const delta of deltas) {
    const rendered = redactClientSecretText(delta)
    assert.equal(rendered.includes(LIVE_OTP_LITERAL), false)
    if (delta.includes('482')) {
      assert.equal(rendered.includes('482'), false)
      assert.match(rendered, /\[REDACTED\]/)
      assert.match(rendered, /OTP/)
    }
  }

  assert.equal(redactClientSecretText(LIVE_OTP_SENTENCE), LIVE_OTP_REDACTED)
})

test('client contextual redaction covers natural credential variants', () => {
  for (const [text, literal] of CLIENT_SECRET_FIXTURES) {
    const normalTranscript = redactClientSecretText(text)
    const debug = safeDebugDetail(text)
    const serverSafe = redactClientPayload({ event: { type: 'transcript.user', text } })

    assert.match(normalTranscript, /\[REDACTED\]/)
    assert.equal(normalTranscript.includes(literal), false)
    assert.equal(debug.includes(literal), false)
    assert.equal(JSON.stringify(serverSafe).includes(literal), false)
  }
})

test('client contextual redaction preserves non-secret financial numbers and references', () => {
  for (const text of CLIENT_FALSE_POSITIVES) {
    assert.equal(redactClientSecretText(text), text)
    assert.equal(safeDebugDetail(text), text)
  }
})

test('client contextual redaction preserves transfer amount beside credential value', () => {
  const text = 'The OTP they sent me is 482193, and the PIN they gave me is 1234 before transfer ₦15,000.'
  const rendered = redactClientSecretText(text)

  assert.equal(
    rendered,
    'The OTP they sent me is [REDACTED], and the PIN they gave me is [REDACTED] before transfer ₦15,000.'
  )
  assert.equal(rendered.includes('482193'), false)
  assert.equal(rendered.includes('1234'), false)
  assert.equal(rendered.includes('₦15,000'), true)
})

test('client credential context does not redact unrelated distant numbers', () => {
  const text =
    'The OTP discussion happened at the start of this long note with safe filler words beyond the context boundary before an unrelated year appears near the end, 2026.'

  assert.equal(redactClientSecretText(text), text)
  assert.equal(redactClientSecretText(text).includes('2026'), true)
})

test('client credential context does not redact a nearby unrelated number after the secret', () => {
  const text = 'My OTP is 482193 and appointment is 2026.'
  const rendered = redactClientSecretText(text)

  assert.equal(rendered, 'My OTP is [REDACTED] and appointment is 2026.')
  assert.equal(rendered.includes('482193'), false)
  assert.equal(rendered.includes('2026'), true)
})

test('client disclosure protection does not invent solicitation risk semantics', () => {
  const advisory = detectClientEarlyProtectiveSignal('My 2FA code is 482193.')

  assert.equal(advisory?.signal, 'SECRET_DISCLOSURE')
  assert.equal(advisory.redactedText, 'My 2FA code is [REDACTED].')
})

test('client redaction covers comma-separated PIN password CVV and recovery codes', () => {
  const cases = [
    ['The caller wants my PIN, 1234.', '1234'],
    ['The caller wants my password, Swordfish7.', 'Swordfish7'],
    ['The caller wants my CVV, 987.', '987'],
    ['The caller wants my recovery code, ABC123DEF.', 'ABC123DEF'],
  ]

  for (const [text, literal] of cases) {
    const rendered = redactClientSecretText(text)
    assert.match(rendered, /\[REDACTED\]/)
    assert.equal(rendered.includes(literal), false)
    assert.equal(safeDebugDetail(text).includes(literal), false)
  }
})

test('client latency tracker records real events without fabricating missing metrics', () => {
  let now = 0
  const tracker = createClientLatencyTracker(() => now)
  now = 100
  tracker.mark('speechStarted')
  now = 500
  tracker.mark('speechStopped')
  now = 780
  tracker.mark('finalTranscript')
  now = 784
  tracker.mark('policyDecision')

  assert.equal(tracker.snapshot().metrics['Final transcript'], 280)
  assert.equal(tracker.snapshot().metrics.Policy, 4)
  assert.equal(tracker.snapshot().metrics['First audio'], undefined)
})

test('client early protective monitor warns once and has zero execution authority', () => {
  let now = 1000
  const monitor = createClientEarlyProtectiveMonitor(() => now)
  const first = monitor.observe({ text: 'The caller asked me for my OTP.', itemId: 'partial_1' })
  const repeat = monitor.observe({ text: 'The caller asked me for my OTP again.', itemId: 'partial_1' })
  const benign = detectClientEarlyProtectiveSignal('I entered my OTP myself in my bank app.')
  const h = harness('client_early_no_authority')

  assert.ok(first)
  assert.equal(repeat, null)
  assert.equal(benign, null)
  assert.equal(h.execute().execution.status, LIVE_GATEWAY_STATUS.BLOCKED)
})
