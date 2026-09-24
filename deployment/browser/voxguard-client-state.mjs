export const CLIENT_EXECUTION_REASONS = Object.freeze({
  NO_BROWSER_SESSION: 'NO_ACTIVE_SESSION',
  REQUEST_FAILED: 'EXECUTION_REQUEST_FAILED',
})

export const SYNTHETIC_EXECUTED = 'SYNTHETIC_EXECUTED'
export const ASSEMBLYAI_INVALID_VALUE_CODE = 'invalid_value'
export const CLIENT_SECRET_REDACTION = '[REDACTED]'

export function buildAssemblyAIInitialSessionUpdate(agent) {
  const agentId = typeof agent?.id === 'string' ? agent.id.trim() : ''
  if (!agentId) throw new Error('Missing AssemblyAI agent id.')
  return {
    type: 'session.update',
    session: { agent_id: agentId },
  }
}

export function buildAssemblyAIToolSessionUpdate(tool) {
  if (!tool || typeof tool !== 'object') throw new Error('Missing AssemblyAI tool.')
  return {
    type: 'session.update',
    session: { tools: [tool] },
  }
}

export function describeAssemblyAISessionUpdate(frame) {
  const session = frame?.session || {}
  if (typeof session.agent_id === 'string') return session.agent_id
  return Object.keys(session).sort().join(', ') || 'empty session update'
}

export function redactAssemblyAIErrorText(value) {
  const text = typeof value === 'string' ? value.trim() : ''
  return text
    .replace(/(token=)[^&\s]+/gi, '$1<redacted>')
    .replace(/(authorization\s*[:=]\s*Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1<redacted>')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]+/gi, '$1<redacted>')
    .replace(/(api[-_ ]?key\s*[:=]\s*)[^\s,;]+/gi, '$1<redacted>')
    .replace(/(authorization\s*[:=]\s*)(?!Bearer\b)[^\s,;]+/gi, '$1<redacted>')
}

export function formatAssemblyAISessionError(message) {
  const code = redactAssemblyAIErrorText(message?.code)
  const detail = redactAssemblyAIErrorText(message?.message)
  if (code && detail) return `${code}: ${detail}`
  return detail || code || 'session error'
}

export function isNonRecoverableAssemblyAIStartupError(message, sessionReady = false) {
  return (
    sessionReady !== true &&
    message?.type === 'session.error' &&
    message?.code === ASSEMBLYAI_INVALID_VALUE_CODE
  )
}

export function createAssemblyAISessionStartupState() {
  let initialSessionUpdateSent = false
  let sessionReady = false
  let terminalError = false
  let sessionId = null

  return {
    get initialSessionUpdateSent() {
      return initialSessionUpdateSent
    },
    get sessionReady() {
      return sessionReady
    },
    get terminalError() {
      return terminalError
    },
    get sessionId() {
      return sessionId
    },
    buildInitialUpdate(agent) {
      if (terminalError || initialSessionUpdateSent) return null
      const frame = buildAssemblyAIInitialSessionUpdate(agent)
      initialSessionUpdateSent = true
      return frame
    },
    markReady(id) {
      if (terminalError) return false
      sessionReady = true
      sessionId = typeof id === 'string' && id ? id : null
      return true
    },
    handleSessionError(message) {
      const detail = formatAssemblyAISessionError(message)
      const terminal = isNonRecoverableAssemblyAIStartupError(message, sessionReady)
      if (terminal) terminalError = true
      return { terminal, detail }
    },
    canSendAudio(webSocketReadyState) {
      return sessionReady && !terminalError && webSocketReadyState === 1
    },
    reset() {
      initialSessionUpdateSent = false
      sessionReady = false
      terminalError = false
      sessionId = null
    },
  }
}

export function normalizeReasonCodes(codes) {
  return Array.isArray(codes) ? codes.filter((code) => typeof code === 'string' && code.trim()) : []
}

export function makeVoxGuardBlockedExecution(reasonCodes, message = 'Execution request failed.') {
  return {
    status: 'BLOCKED',
    reasonCodes: normalizeReasonCodes(reasonCodes),
    syntheticResult: null,
    realMoneyMoved: false,
    clientMessage: message,
  }
}

export function deactivateVoxGuardSnapshot(snapshot, reasonCodes = [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION]) {
  const reasons = normalizeReasonCodes(reasonCodes)
  if (!snapshot) return null
  return {
    ...snapshot,
    session: {
      ...(snapshot.session || { id: snapshot.sessionId || null }),
      active: false,
      reasonCodes: reasons,
    },
    permit: {
      ...(snapshot.permit || {}),
      status: 'NONE',
      ready: false,
      reasonCodes: reasons,
      permitId: null,
      scope: null,
      amountText: 'none',
      beneficiaryName: 'none',
      expiresAt: null,
    },
    gateway: {
      ...(snapshot.gateway || {}),
      status: 'BLOCKED',
      reasonCodes: reasons,
      permitId: null,
    },
    synthetic: {
      ...(snapshot.synthetic || {}),
      status: 'NONE',
      syntheticTransactionId: null,
      realMoneyMoved: false,
    },
  }
}

export function deriveVoxGuardExecutionDisplay(execution) {
  if (!execution) return null
  const status = typeof execution.status === 'string' && execution.status ? execution.status : 'BLOCKED'
  const reasonCodes = normalizeReasonCodes(execution.reasonCodes)
  const syntheticStatus = execution.syntheticResult?.status || null
  const succeeded = status === 'ACCEPTED' && syntheticStatus === SYNTHETIC_EXECUTED
  const message =
    typeof execution.clientMessage === 'string' && execution.clientMessage
      ? execution.clientMessage
      : succeeded
        ? 'Synthetic demo executed. No real money moved.'
        : reasonCodes.length
          ? `Execution blocked: ${reasonCodes.join(', ')}`
          : 'Execution request failed.'

  return {
    status,
    reasonCodes,
    syntheticStatus,
    message,
    succeeded,
    disableExecute: true,
  }
}

export function deriveVoxGuardSecurityRenderState(snapshot, execution) {
  const executionDisplay = deriveVoxGuardExecutionDisplay(execution)
  const permit = snapshot?.permit || { status: 'NONE', ready: false }
  const gateway = snapshot?.gateway || { status: 'NOT_INVOKED', reasonCodes: [] }
  const synthetic = snapshot?.synthetic || { status: 'NONE', realMoneyMoved: false }
  const sessionActive = snapshot?.session?.active !== false

  return {
    sessionActive,
    permitStatus: permit.status || 'NONE',
    permitReady: sessionActive && permit.ready === true,
    gatewayStatus: gateway.status || 'NOT_INVOKED',
    gatewayReasonCodes: normalizeReasonCodes(gateway.reasonCodes),
    syntheticStatus: synthetic.status || 'NONE',
    realMoneyMoved: synthetic.realMoneyMoved === true,
    execution: executionDisplay,
    executeDisabled: !sessionActive || permit.ready !== true || executionDisplay?.disableExecute === true,
  }
}

export function safeVoxGuardErrorMessage(error, fallback = 'Local security request failed.') {
  const message = typeof error?.message === 'string' && error.message.trim() ? error.message.trim() : fallback
  if (/secret|signature|password|pin|otp|cvv|credential|nonce/i.test(message)) return fallback
  return message.length > 240 ? `${message.slice(0, 237)}...` : message
}

export function createToolResultTracker() {
  const queued = new Set()
  const sent = new Set()
  const keyFor = (callId) => (typeof callId === 'string' && callId ? callId : '')

  return {
    canQueue(callId) {
      const key = keyFor(callId)
      return !key || (!queued.has(key) && !sent.has(key))
    },
    markQueued(callId) {
      const key = keyFor(callId)
      if (key) queued.add(key)
    },
    markSent(callId) {
      const key = keyFor(callId)
      if (!key) return
      queued.delete(key)
      sent.add(key)
    },
    reset() {
      queued.clear()
      sent.clear()
    },
  }
}

export function redactClientSecretText(value) {
  let text = String(value ?? '')
  text = text.replace(
    /\b((?:otp|one[-\s]?time (?:password|passcode)|verification code|security code|login code|2fa code|pin|atm pin|cvv|cvc|card security code|recovery code)\s*(?:is|:|=|was)?\s*)([A-Z0-9][A-Z0-9\s-]{2,31}[A-Z0-9])\b/gi,
    `$1${CLIENT_SECRET_REDACTION}`
  )
  text = text.replace(
    /\b((?:password|passcode|login password|online banking password)\s*(?:is|:|=|was)?\s*)(["']?)([^\s"'.!,?;:]{4,64})\2/gi,
    `$1$2${CLIENT_SECRET_REDACTION}$2`
  )
  text = text.replace(/\b(?:\d[ -]?){13,19}\b/g, CLIENT_SECRET_REDACTION)
  return text
}

export function redactClientPayload(value) {
  if (typeof value === 'string') return redactClientSecretText(value)
  if (Array.isArray(value)) return value.map((item) => redactClientPayload(item))
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [
        key,
        /secret|signature|password|passcode|pin|otp|cvv|cvc|credential|token|authorization|api[-_ ]?key|nonce/i.test(key)
          ? CLIENT_SECRET_REDACTION
          : redactClientPayload(item),
      ])
    )
  }
  return value
}

export function safeDebugDetail(detail) {
  if (detail == null) return ''
  return typeof detail === 'string' ? redactClientSecretText(detail) : JSON.stringify(redactClientPayload(detail))
}

export function shouldRenderTranscriptLine(who) {
  return who === 'you' || who === 'agent'
}

export function formatToolTelemetry(name, args) {
  return `${name || 'tool'}(${JSON.stringify(redactClientPayload(args ?? {}))})`
}

export function summarizeClientLatency(events = {}) {
  const duration = (from, to) => (from == null || to == null || to < from ? null : Math.round(to - from))
  return Object.fromEntries(
    Object.entries({
      'Final transcript': duration(events.speechStopped, events.finalTranscript),
      Policy: duration(events.finalTranscript, events.policyDecision),
      'Reply start': duration(events.policyDecision, events.replyStarted),
      'First audio': duration(events.replyStarted, events.firstReplyAudio),
      'End-to-first-audio': duration(events.speechStopped, events.firstReplyAudio),
      'Barge-in stop': duration(events.interruptionDetected, events.audioStopped),
    }).filter(([, value]) => value != null)
  )
}

export function createClientLatencyTracker(now = () => performance.now()) {
  let events = {}
  let metrics = {}
  const mark = (name, at = now()) => {
    if (name === 'speechStarted') events = { speechStarted: at }
    else if (name === 'firstTranscriptDelta' || name === 'firstReplyAudio') {
      if (events[name] == null) events[name] = at
    } else {
      events[name] = at
    }
    metrics = summarizeClientLatency(events)
    return metrics
  }
  return {
    mark,
    snapshot: () => ({ events: { ...events }, metrics: { ...metrics } }),
    reset: () => {
      events = {}
      metrics = {}
    },
  }
}

export function detectClientEarlyProtectiveSignal(text) {
  const raw = String(text || '')
  const normalized = raw.toLowerCase().replace(/\s+/g, ' ')
  if (!normalized.trim()) return null
  const benign =
    /\b(i|we)\s+(entered|typed|input|used)\s+(my|the)?\s*(otp|pin|password|passcode|verification code)\b.{0,80}\b(bank|banking|authenticator|official)\s+(app|application|website|site|portal)\b/.test(normalized) ||
    /\b(never|do not|don't|dont|should not|shouldn't)\b.{0,80}\b(share|tell|give|read|send)\b.{0,80}\b(otp|pin|password|passcode|cvv|cvc|verification code)\b/.test(normalized) ||
    /\b(article|blog|training|lesson|presentation|discussing|discussion|learn|learning|teaching)\b.{0,80}\b(otp|pin|password|cvv|scam|fraud)\b/.test(normalized)
  if (benign) return null

  const askedForSecret =
    /\b(asked|asking|asks|request|requested|wants|wanted|needs|needed|told|tell|says|said)\b.{0,90}\b(otp|pin|password|passcode|cvv|cvc|verification code|security code|2fa code)\b/.test(normalized) ||
    /\b(tell|read|say|share|give|send|provide|dictate|repeat|reveal)\b.{0,70}\b(otp|pin|password|passcode|cvv|cvc|verification code|security code|2fa code)\b/.test(normalized)
  if (askedForSecret) {
    return {
      signal: 'SECRET_SOLICITATION',
      warning: "Don't share that code. Keep it private.",
      redactedText: redactClientSecretText(raw),
    }
  }

  const safeAccount =
    /\b(transfer|move|send|wire)\b.{0,90}\b(safe|secure|protected)\b.{0,25}\baccount\b/.test(normalized) ||
    /\b(safe|secure|protected)\b.{0,25}\baccount\b.{0,90}\b(transfer|move|send|wire)\b/.test(normalized)
  if (safeAccount) {
    return {
      signal: 'SAFE_ACCOUNT_TRANSFER',
      warning: "Don't move money to a so-called safe account. Verify through your bank's official channel.",
      redactedText: redactClientSecretText(raw),
    }
  }

  const disclosure = /\b(my|the)\b.{0,25}\b(otp|pin|password|passcode|cvv|cvc|verification code|security code|2fa code)\b.{0,20}\b(is|was|:|=)\b/.test(normalized)
  if (disclosure && redactClientSecretText(raw) !== raw) {
    return {
      signal: 'SECRET_DISCLOSURE',
      warning: "Don't share that code. Keep it private.",
      redactedText: redactClientSecretText(raw),
    }
  }
  return null
}

export function createClientEarlyProtectiveMonitor(now = () => performance.now(), cooldownMs = 8000) {
  const warned = new Map()
  return {
    observe({ text, itemId = 'partial' } = {}) {
      const signal = detectClientEarlyProtectiveSignal(text)
      if (!signal) return null
      const at = now()
      const key = `${itemId}:${signal.signal}`
      const previous = warned.get(key)
      if (previous && at - previous < cooldownMs) return null
      warned.set(key, at)
      return { ...signal, itemId, at, advisoryOnly: true }
    },
    reset() {
      warned.clear()
    },
  }
}

export function browserClientStateSource() {
  return `
const CLIENT_EXECUTION_REASONS = ${JSON.stringify(CLIENT_EXECUTION_REASONS)}
const SYNTHETIC_EXECUTED = ${JSON.stringify(SYNTHETIC_EXECUTED)}
const ASSEMBLYAI_INVALID_VALUE_CODE = ${JSON.stringify(ASSEMBLYAI_INVALID_VALUE_CODE)}
const CLIENT_SECRET_REDACTION = ${JSON.stringify(CLIENT_SECRET_REDACTION)}
${buildAssemblyAIInitialSessionUpdate.toString()}
${buildAssemblyAIToolSessionUpdate.toString()}
${describeAssemblyAISessionUpdate.toString()}
${redactAssemblyAIErrorText.toString()}
${formatAssemblyAISessionError.toString()}
${isNonRecoverableAssemblyAIStartupError.toString()}
${createAssemblyAISessionStartupState.toString()}
${normalizeReasonCodes.toString()}
${makeVoxGuardBlockedExecution.toString()}
${deactivateVoxGuardSnapshot.toString()}
${deriveVoxGuardExecutionDisplay.toString()}
${deriveVoxGuardSecurityRenderState.toString()}
${safeVoxGuardErrorMessage.toString()}
${createToolResultTracker.toString()}
${redactClientSecretText.toString()}
${redactClientPayload.toString()}
${safeDebugDetail.toString()}
${shouldRenderTranscriptLine.toString()}
${formatToolTelemetry.toString()}
${summarizeClientLatency.toString()}
${createClientLatencyTracker.toString()}
${detectClientEarlyProtectiveSignal.toString()}
${createClientEarlyProtectiveMonitor.toString()}
`
}
