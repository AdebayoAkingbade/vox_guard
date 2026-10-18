import { createSyntheticBankService, createToolGateway } from '../gateway/index.mjs'
import {
  DEMO_BENEFICIARIES,
  POLICY_DECISIONS,
  formatMoney,
} from '../firewall/index.mjs'
import {
  AUDIT_EVENTS,
  GATEWAY_STATUS,
  PERMIT_REASONS,
  PERMIT_STATUS,
  SYNTHETIC_TRANSFER_STATUS,
  createAuditLog,
  createExecutionPermitIssuer,
  createExecutionPermitValidator,
} from '../permit/index.mjs'
import { randomNonce, randomSecret } from '../permit/crypto.mjs'
import { redactTranscriptEvent } from '../shield/index.mjs'
import { createVoxGuardLiveCoordinator } from './coordinator.mjs'

export const LIVE_PERMIT_STATUS = Object.freeze({
  NONE: 'NONE',
  READY: 'READY',
  STALE: 'STALE',
  CONSUMED: 'CONSUMED',
  EXPIRED: 'EXPIRED',
  REJECTED: 'REJECTED',
})

export const LIVE_GATEWAY_STATUS = Object.freeze({
  NOT_INVOKED: 'NOT_INVOKED',
  BLOCKED: 'BLOCKED',
  ACCEPTED: GATEWAY_STATUS.ACCEPTED,
  REJECTED: GATEWAY_STATUS.REJECTED,
})

export const LIVE_VOICE_STATUS = Object.freeze({
  ACTIVE: 'ACTIVE',
  ENDED: 'ENDED',
  CLOSED: 'CLOSED',
})

export const LIVE_EXECUTION_REASONS = Object.freeze({
  NO_ACTIVE_SESSION: 'NO_ACTIVE_SESSION',
  NO_ACTIVE_PROPOSAL: 'NO_ACTIVE_PROPOSAL',
  NO_READY_PERMIT: 'NO_READY_PERMIT',
  VOICE_SESSION_ENDED: 'VOICE_SESSION_ENDED',
})

export const DEFAULT_PERMIT_TTL_MS = 120_000

function nowMs(now) {
  const value = now()
  if (value instanceof Date) return value.getTime()
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : Number(value)
}

function nowIso(now) {
  const value = now()
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.toISOString()
  return new Date(value).toISOString()
}

function beneficiaryNameFor(id) {
  return DEMO_BENEFICIARIES.find((beneficiary) => beneficiary.id === id)?.displayName || id || 'unresolved beneficiary'
}

function permitScope(payload) {
  if (!payload) return null
  return {
    actionType: payload.actionType,
    proposalId: payload.proposalId,
    proposalRevision: payload.proposalRevision,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    amountText: formatMoney({ currency: payload.currency, amountMinor: payload.amountMinor }),
    beneficiaryId: payload.beneficiaryId,
    beneficiaryName: beneficiaryNameFor(payload.beneficiaryId),
    policyDecisionId: payload.policyDecisionId,
    policyVersion: payload.policyVersion,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
  }
}

function permitMatchesContext(permit, context) {
  const payload = permit?.payload
  const proposal = context.proposal
  const decision = context.decision
  if (!payload || !proposal || !decision) return false
  return (
    payload.proposalId === proposal.id &&
    payload.proposalRevision === proposal.revision &&
    payload.proposalFingerprint === proposal.proposalFingerprint &&
    payload.amountMinor === proposal.amount?.amountMinor &&
    payload.currency === proposal.amount?.currency &&
    payload.beneficiaryId === proposal.beneficiary?.id &&
    payload.policyDecisionId === decision.decisionId &&
    payload.policyVersion === decision.evaluatedPolicyVersion &&
    payload.securityContextFingerprint === decision.securityContextFingerprint
  )
}

function isExpired(permit, now) {
  return nowMs(now) > Date.parse(permit?.payload?.expiresAt)
}

function publicPermit(session) {
  const payload = session.currentPermit?.payload
  const scope = permitScope(payload)
  return {
    status: session.permitStatus,
    ready: session.permitStatus === LIVE_PERMIT_STATUS.READY,
    reasonCodes: session.permitReasonCodes,
    permitId: payload?.permitId || null,
    actionType: scope?.actionType || null,
    amountMinor: scope?.amountMinor ?? null,
    currency: scope?.currency || null,
    amountText: scope?.amountText || 'none',
    beneficiaryId: scope?.beneficiaryId || null,
    beneficiaryName: scope?.beneficiaryName || 'none',
    proposalRevision: scope?.proposalRevision ?? null,
    policyDecisionId: scope?.policyDecisionId || null,
    policyVersion: scope?.policyVersion || null,
    expiresAt: scope?.expiresAt || null,
    scope,
  }
}

function publicGateway(session) {
  return {
    status: session.lastGatewayStatus,
    reasonCodes: session.lastGatewayReasonCodes,
    permitId: session.lastGatewayPermitId,
    syntheticTransactionId: session.lastSyntheticResult?.syntheticTransactionId || null,
  }
}

function publicSynthetic(session) {
  return {
    status: session.lastSyntheticResult?.status || 'NONE',
    syntheticTransactionId: session.lastSyntheticResult?.syntheticTransactionId || null,
    note: session.lastSyntheticResult?.note || 'No synthetic transaction has run.',
    realMoneyMoved: false,
    invocationCount: session.bank.invocationCount(),
  }
}

function publicAudit(session) {
  return {
    eventCount: session.auditLog.count(),
    permitIssued: session.auditLog.count(AUDIT_EVENTS.PERMIT_ISSUED),
    permitRejected: session.auditLog.count(AUDIT_EVENTS.PERMIT_REJECTED),
    gatewayAccepted: session.auditLog.count(AUDIT_EVENTS.GATEWAY_ACCEPTED),
    gatewayRejected: session.auditLog.count(AUDIT_EVENTS.GATEWAY_REJECTED),
    syntheticExecuted: session.auditLog.count(AUDIT_EVENTS.SYNTHETIC_TRANSFER_EXECUTED),
  }
}

function publicSession(session, { active = true, reasonCodes = [] } = {}) {
  return {
    id: session.sessionId,
    active,
    reasonCodes,
  }
}

function publicVoice(session) {
  return {
    status: session.voiceStatus,
    active: session.voiceStatus === LIVE_VOICE_STATUS.ACTIVE,
    endedAt: session.voiceEndedAt,
  }
}

function missingSessionSnapshot(sessionId) {
  const key = sessionId || 'local-session'
  return {
    sessionId: key,
    session: {
      id: key,
      active: false,
      reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
    },
    status: 'NO_ACTIVE_SESSION',
    turnCount: 0,
    lastUserText: '',
    pendingChallenge: false,
    proposal: null,
    decision: null,
    risk: { count: 0, signals: [], findings: [] },
    notice: { code: LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION },
    spokenResponse: 'I could not find the active local safety session. No money has been moved.',
    conversation: {
      assistantSpeaking: false,
      lastReplyStatus: 'NONE',
      lastReplyInterrupted: false,
      interruptionCount: 0,
      lastInterruptionAt: null,
      lastEventType: null,
      lastEventAt: null,
    },
    language: {
      detectedLanguages: ['en'],
      primaryLanguage: 'en',
      primaryLanguageName: 'English',
      codeSwitched: false,
      validationStatus: 'NATIVE_REVIEWED',
      responseLanguagePreference: 'AUTO',
      responseLanguage: 'ENGLISH',
      sttLanguage: 'UNKNOWN',
      displayName: 'English',
      securityConcepts: [],
    },
    voice: {
      status: LIVE_VOICE_STATUS.CLOSED,
      active: false,
      endedAt: null,
    },
    permit: {
      status: LIVE_PERMIT_STATUS.NONE,
      ready: false,
      reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
      permitId: null,
      actionType: null,
      amountMinor: null,
      currency: null,
      amountText: 'none',
      beneficiaryId: null,
      beneficiaryName: 'none',
      proposalRevision: null,
      policyDecisionId: null,
      policyVersion: null,
      expiresAt: null,
      scope: null,
    },
    gateway: {
      status: LIVE_GATEWAY_STATUS.BLOCKED,
      reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
      permitId: null,
      syntheticTransactionId: null,
    },
    synthetic: {
      status: 'NONE',
      syntheticTransactionId: null,
      note: 'No synthetic transaction has run.',
      realMoneyMoved: false,
      invocationCount: 0,
    },
    audit: {
      eventCount: 0,
      permitIssued: 0,
      permitRejected: 0,
      gatewayAccepted: 0,
      gatewayRejected: 0,
      syntheticExecuted: 0,
    },
  }
}

function decorateSnapshot(session, snapshot, options = {}) {
  return {
    ...snapshot,
    session: publicSession(session, options),
    voice: publicVoice(session),
    permit: publicPermit(session),
    gateway: publicGateway(session),
    synthetic: publicSynthetic(session),
    audit: publicAudit(session),
  }
}

function setPermitState(session, status, reasonCodes = []) {
  session.permitStatus = status
  session.permitReasonCodes = reasonCodes
}

function resetCurrentExecutionState(session) {
  session.lastGatewayStatus = LIVE_GATEWAY_STATUS.NOT_INVOKED
  session.lastGatewayReasonCodes = []
  session.lastGatewayPermitId = session.currentPermit?.payload?.permitId || null
  session.lastSyntheticResult = null
}

function clearCurrentPermit(session, status, reasonCodes = []) {
  session.currentPermit = null
  setPermitState(session, status, reasonCodes)
  resetCurrentExecutionState(session)
}

function issuePermitForCurrentAllow(session, context) {
  const issued = session.issuer.issuePermit({
    proposal: context.proposal,
    riskFindings: context.riskFindings,
    decision: context.decision,
  })
  if (issued.status !== PERMIT_STATUS.ISSUED) {
    session.currentPermit = null
    setPermitState(session, LIVE_PERMIT_STATUS.REJECTED, issued.reasonCodes)
    return
  }
  session.currentPermit = issued.permit
  setPermitState(session, LIVE_PERMIT_STATUS.READY, [])
  resetCurrentExecutionState(session)
}

function syncPermitState(session, { issuePermit = true, refreshExpiredPermit = false } = {}) {
  const context = session.coordinator.trustedExecutionContext()
  const decision = context.decision

  if (!context.proposal || !decision) {
    setPermitState(
      session,
      session.currentPermit ? LIVE_PERMIT_STATUS.STALE : LIVE_PERMIT_STATUS.NONE,
      [LIVE_EXECUTION_REASONS.NO_ACTIVE_PROPOSAL]
    )
    if (session.currentPermit) resetCurrentExecutionState(session)
    return context
  }

  if (decision.decision !== POLICY_DECISIONS.ALLOW) {
    if (session.currentPermit) {
      setPermitState(session, LIVE_PERMIT_STATUS.STALE, decision.reasonCodes)
      resetCurrentExecutionState(session)
    } else if (decision.decision === POLICY_DECISIONS.DENY) {
      setPermitState(session, LIVE_PERMIT_STATUS.REJECTED, [PERMIT_REASONS.DENY_DECISION])
    } else {
      setPermitState(session, LIVE_PERMIT_STATUS.NONE, [PERMIT_REASONS.CHALLENGE_DECISION])
    }
    return context
  }

  if (session.currentPermit && permitMatchesContext(session.currentPermit, context)) {
    if (session.consumedPermitIds.has(session.currentPermit.payload.permitId)) {
      setPermitState(session, LIVE_PERMIT_STATUS.CONSUMED, [PERMIT_REASONS.PERMIT_ALREADY_USED])
    } else if (isExpired(session.currentPermit, session.now)) {
      if (issuePermit && refreshExpiredPermit) {
        issuePermitForCurrentAllow(session, context)
      } else {
        setPermitState(session, LIVE_PERMIT_STATUS.EXPIRED, [PERMIT_REASONS.PERMIT_EXPIRED])
      }
    } else {
      setPermitState(session, LIVE_PERMIT_STATUS.READY, [])
    }
    return context
  }

  if (!issuePermit) {
    setPermitState(
      session,
      session.currentPermit ? LIVE_PERMIT_STATUS.STALE : LIVE_PERMIT_STATUS.NONE,
      session.currentPermit ? [PERMIT_REASONS.PROPOSAL_FINGERPRINT_MISMATCH] : [LIVE_EXECUTION_REASONS.NO_READY_PERMIT]
    )
    if (session.currentPermit) resetCurrentExecutionState(session)
    return context
  }

  issuePermitForCurrentAllow(session, context)
  return context
}

function makeBlockedExecution(session, reasonCodes, context = null) {
  const reasons = Array.isArray(reasonCodes) ? reasonCodes : [reasonCodes]
  session.lastGatewayStatus = LIVE_GATEWAY_STATUS.BLOCKED
  session.lastGatewayReasonCodes = reasons
  session.lastGatewayPermitId = session.currentPermit?.payload?.permitId || null
  return {
    status: LIVE_GATEWAY_STATUS.BLOCKED,
    reasonCodes: reasons,
    syntheticResult: null,
    sessionId: session.sessionId,
    proposalId: context?.proposal?.id || null,
    policyDecisionId: context?.decision?.decisionId || null,
    permitId: session.currentPermit?.payload?.permitId || null,
  }
}

function makeMissingSessionExecution(sessionId) {
  return {
    status: LIVE_GATEWAY_STATUS.BLOCKED,
    reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
    syntheticResult: null,
    sessionId,
    proposalId: null,
    policyDecisionId: null,
    permitId: null,
  }
}

function makeVoiceEndedToolResult(snapshot) {
  return {
    type: 'VOXGUARD_SECURITY_DECISION',
    status: 'DENIED',
    decision: 'DENY',
    eligibleForFutureGateway: false,
    spokenResponse: 'The voice session has ended. No new voice authorization can be accepted. No money has been moved.',
    reasonCodes: [LIVE_EXECUTION_REASONS.VOICE_SESSION_ENDED],
    proposal: null,
    risk: snapshot.risk,
  }
}

function enforceSpokenPermitConsistency(result, snapshot) {
  if (result?.toolResult?.decision !== POLICY_DECISIONS.ALLOW) return result
  if (snapshot?.permit?.status === LIVE_PERMIT_STATUS.READY && snapshot?.permit?.ready === true) return result

  return {
    ...result,
    toolResult: {
      ...result.toolResult,
      status: 'DENIED',
      decision: POLICY_DECISIONS.DENY,
      eligibleForFutureGateway: false,
      spokenResponse: 'I could not prepare the protected demo execution permit. No money has been moved.',
      reasonCodes: snapshot?.permit?.reasonCodes?.length
        ? snapshot.permit.reasonCodes
        : [LIVE_EXECUTION_REASONS.NO_READY_PERMIT],
    },
  }
}

function createSession({ sessionId, now, signingSecret, permitTtlMs, nonceSource }) {
  const auditLog = createAuditLog({ now })
  const consumedPermits = new Set()
  const issuer = createExecutionPermitIssuer({
    signingSecret,
    now,
    ttlMs: permitTtlMs,
    nonceSource,
    auditLog,
  })
  const validator = createExecutionPermitValidator({ signingSecret, now, consumedPermits })
  const bank = createSyntheticBankService({ now })
  const gateway = createToolGateway({ validator, bankService: bank, auditLog })

  return {
    sessionId,
    now,
    coordinator: createVoxGuardLiveCoordinator({ sessionId, now }),
    auditLog,
    issuer,
    validator,
    bank,
    gateway,
    currentPermit: null,
    consumedPermitIds: new Set(),
    permitStatus: LIVE_PERMIT_STATUS.NONE,
    permitReasonCodes: [],
    lastGatewayStatus: LIVE_GATEWAY_STATUS.NOT_INVOKED,
    lastGatewayReasonCodes: [],
    lastGatewayPermitId: null,
    lastSyntheticResult: null,
    permitTtlMs,
    voiceStatus: LIVE_VOICE_STATUS.ACTIVE,
    voiceEndedAt: null,
  }
}

export function createLiveSessionStore({
  now = () => new Date().toISOString(),
  signingSecret = randomSecret(),
  permitTtlMs = DEFAULT_PERMIT_TTL_MS,
  nonceSource = randomNonce,
} = {}) {
  const sessions = new Map()

  function keyFor(sessionId) {
    return sessionId || 'local-session'
  }

  function create(sessionId) {
    const key = keyFor(sessionId)
    const session = createSession({ sessionId: key, now, signingSecret, permitTtlMs, nonceSource })
    sessions.set(key, session)
    return session
  }

  function ensure(sessionId) {
    const key = keyFor(sessionId)
    const session = sessions.get(key)
    if (session && session.voiceStatus !== LIVE_VOICE_STATUS.ACTIVE) {
      sessions.delete(key)
      return create(key)
    }
    return session || create(key)
  }

  function currentSnapshot(session, options) {
    syncPermitState(session, options)
    return decorateSnapshot(session, session.coordinator.snapshot())
  }

  function get(sessionId) {
    return sessions.get(keyFor(sessionId)) || null
  }

  function requireSessionSnapshot(sessionId) {
    return missingSessionSnapshot(keyFor(sessionId))
  }

  function closeSnapshot(session) {
    session.voiceStatus = LIVE_VOICE_STATUS.CLOSED
    session.voiceEndedAt = session.voiceEndedAt || nowIso(session.now)
    clearCurrentPermit(session, LIVE_PERMIT_STATUS.NONE, [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION])
    session.lastGatewayStatus = LIVE_GATEWAY_STATUS.BLOCKED
    session.lastGatewayReasonCodes = [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION]
    session.lastGatewayPermitId = null
    return decorateSnapshot(session, session.coordinator.snapshot(), {
      active: false,
      reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
    })
  }

  function voiceEndSnapshot(session) {
    if (session.voiceStatus === LIVE_VOICE_STATUS.ACTIVE) {
      session.voiceStatus = LIVE_VOICE_STATUS.ENDED
      session.voiceEndedAt = nowIso(session.now)
    }
    return currentSnapshot(session, { issuePermit: false })
  }

  return {
    start(sessionId) {
      return currentSnapshot(ensure(sessionId), { issuePermit: false })
    },

    ingestTranscript(sessionId, event) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      if (session.voiceStatus !== LIVE_VOICE_STATUS.ACTIVE) return currentSnapshot(session, { issuePermit: false })
      session.coordinator.ingestTranscriptEvent(redactTranscriptEvent(event))
      return currentSnapshot(session, { issuePermit: true })
    },

    ingestIntent(sessionId, toolCall) {
      const session = get(sessionId)
      if (!session) {
        const snapshot = requireSessionSnapshot(sessionId)
        return {
          snapshot,
          toolResult: {
            type: 'VOXGUARD_SECURITY_DECISION',
            status: 'DENIED',
            decision: 'DENY',
            eligibleForFutureGateway: false,
            spokenResponse: snapshot.spokenResponse,
            reasonCodes: [LIVE_EXECUTION_REASONS.NO_ACTIVE_SESSION],
            proposal: null,
            risk: snapshot.risk,
          },
        }
      }
      if (session.voiceStatus !== LIVE_VOICE_STATUS.ACTIVE) {
        const snapshot = currentSnapshot(session, { issuePermit: false })
        return {
          snapshot,
          toolResult: makeVoiceEndedToolResult(snapshot),
        }
      }
      const result = session.coordinator.ingestIntentToolCall(toolCall)
      const snapshot = currentSnapshot(session, {
        issuePermit: true,
        refreshExpiredPermit: result.permitRefreshRequested === true,
      })
      return {
        ...enforceSpokenPermitConsistency(result, snapshot),
        snapshot,
      }
    },

    ingestConversationEvent(sessionId, event) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      if (session.voiceStatus !== LIVE_VOICE_STATUS.ACTIVE) return currentSnapshot(session, { issuePermit: false })
      session.coordinator.ingestConversationEvent(event)
      return currentSnapshot(session, { issuePermit: false })
    },

    executeDemo(sessionId) {
      const session = sessions.get(keyFor(sessionId))
      if (!session) {
        return {
          snapshot: null,
          execution: makeMissingSessionExecution(keyFor(sessionId)),
        }
      }

      const context = syncPermitState(session, { issuePermit: false })
      if (!context.proposal) {
        const execution = makeBlockedExecution(session, LIVE_EXECUTION_REASONS.NO_ACTIVE_PROPOSAL, context)
        return { snapshot: decorateSnapshot(session, session.coordinator.snapshot()), execution }
      }
      if (!session.currentPermit) {
        const execution = makeBlockedExecution(session, LIVE_EXECUTION_REASONS.NO_READY_PERMIT, context)
        return { snapshot: decorateSnapshot(session, session.coordinator.snapshot()), execution }
      }

      const gatewayResult = session.gateway.executeSyntheticTransfer({
        permit: session.currentPermit,
        proposal: context.proposal,
        riskFindings: context.riskFindings,
      })

      session.lastGatewayStatus = gatewayResult.status
      session.lastGatewayReasonCodes = gatewayResult.reasonCodes
      session.lastGatewayPermitId = session.currentPermit.payload.permitId
      if (gatewayResult.status === GATEWAY_STATUS.ACCEPTED) {
        session.consumedPermitIds.add(session.currentPermit.payload.permitId)
        session.lastSyntheticResult = gatewayResult.syntheticResult
      }

      syncPermitState(session, { issuePermit: false })
      return {
        snapshot: decorateSnapshot(session, session.coordinator.snapshot()),
        execution: {
          status: gatewayResult.status,
          reasonCodes: gatewayResult.reasonCodes,
          syntheticResult: gatewayResult.syntheticResult,
          sessionId: session.sessionId,
          proposalId: context.proposal.id,
          policyDecisionId: context.decision?.decisionId || null,
          permitId: session.currentPermit.payload.permitId,
          realMoneyMoved: false,
        },
      }
    },

    snapshot(sessionId) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      return currentSnapshot(session, { issuePermit: false })
    },

    endVoice(sessionId) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      return voiceEndSnapshot(session)
    },

    cancel(sessionId) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      const snapshot = closeSnapshot(session)
      sessions.delete(session.sessionId)
      return snapshot
    },

    end(sessionId) {
      const session = get(sessionId)
      if (!session) return requireSessionSnapshot(sessionId)
      const snapshot = closeSnapshot(session)
      sessions.delete(session.sessionId)
      return snapshot
    },

    reset(sessionId) {
      const session = ensure(sessionId)
      session.coordinator.reset()
      session.currentPermit = null
      session.consumedPermitIds.clear()
      setPermitState(session, LIVE_PERMIT_STATUS.NONE, [])
      session.lastGatewayStatus = LIVE_GATEWAY_STATUS.NOT_INVOKED
      session.lastGatewayReasonCodes = []
      session.lastGatewayPermitId = null
      session.lastSyntheticResult = null
      return currentSnapshot(session, { issuePermit: false })
    },

    size() {
      return sessions.size
    },

    has(sessionId) {
      return sessions.has(keyFor(sessionId))
    },

    cleanupExpired() {
      const removed = []
      for (const session of sessions.values()) {
        syncPermitState(session, { issuePermit: false })
        if (
          session.voiceStatus !== LIVE_VOICE_STATUS.ACTIVE &&
          session.currentPermit &&
          session.permitStatus === LIVE_PERMIT_STATUS.EXPIRED
        ) {
          removed.push(session.sessionId)
          sessions.delete(session.sessionId)
        }
      }
      return removed
    },
  }
}

export function isSyntheticExecuted(result) {
  return result?.syntheticResult?.status === SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED
}
