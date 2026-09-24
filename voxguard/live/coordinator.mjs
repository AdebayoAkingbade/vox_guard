import {
  ACTION_STATES,
  ACTION_TYPES,
  BENEFICIARY_STATUS,
  CONFIRMATION_FIELDS,
  DEMO_BENEFICIARIES,
  EVIDENCE_TYPES,
  POLICY_DECISIONS,
  REASON_CODES,
  evaluateActionPolicy,
  formatMoney,
  isEligibleForFutureGateway,
  normalizeActionProposal,
  reviseActionProposal,
  stableFingerprint,
  withFieldConfirmation,
} from '../firewall/index.mjs'
import { ConversationSentinel, normalizeText } from '../risk/index.mjs'
import { sanitizeIntentArguments } from './intent-tool.mjs'

export const LIVE_STATUS = Object.freeze({
  IDLE: 'IDLE',
  NO_PENDING_PROPOSAL: 'NO_PENDING_PROPOSAL',
  CHALLENGE_REQUIRED: 'CHALLENGE_REQUIRED',
  DENIED: 'DENIED',
  ELIGIBLE_ONLY_NOT_EXECUTED: 'ELIGIBLE ONLY - NOT EXECUTED',
})

export const LIVE_REASON_CODES = Object.freeze({
  AMBIGUOUS_BENEFICIARY: 'AMBIGUOUS_BENEFICIARY',
  FINAL_TRANSCRIPT_REQUIRED: 'FINAL_TRANSCRIPT_REQUIRED',
  MALFORMED_INTENT_OUTPUT: 'MALFORMED_INTENT_OUTPUT',
  NO_EXPLICIT_CONFIRMATION: 'NO_EXPLICIT_CONFIRMATION',
  NO_PENDING_CHALLENGE: 'NO_PENDING_CHALLENGE',
  NO_PENDING_PROPOSAL: 'NO_PENDING_PROPOSAL',
  TOOL_ARGUMENTS_UNTRUSTED: 'TOOL_ARGUMENTS_UNTRUSTED',
})

const INTENT_TYPES = Object.freeze({
  TRANSFER_REQUEST: 'TRANSFER_REQUEST',
  CORRECTION: 'CORRECTION',
  CONFIRMATION: 'CONFIRMATION',
  UNSUPPORTED: 'UNSUPPORTED',
  MALFORMED: 'MALFORMED',
})

const ALLOWED_BENEFICIARY_NAME_CHARS = /[^a-z0-9 ]+/g

function unique(items) {
  return [...new Set(items.filter(Boolean))]
}

function safeIdentifier(value) {
  return String(value || 'local')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 80)
}

function normalizeName(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(ALLOWED_BENEFICIARY_NAME_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

function moneyFromArgs(args, fallbackCurrency = '') {
  if (!Number.isSafeInteger(args.amountMinor)) return null
  const currency = (args.currency || fallbackCurrency || '').trim().toUpperCase()
  return { currency, amountMinor: args.amountMinor }
}

function amountLabel(proposal) {
  return proposal?.amount ? formatMoney(proposal.amount) : 'unresolved amount'
}

function beneficiaryLabel(proposal, beneficiaryResolution) {
  if (proposal?.beneficiary?.displayName) return proposal.beneficiary.displayName
  if (beneficiaryResolution?.input) return beneficiaryResolution.input
  return 'unresolved beneficiary'
}

function hasReason(decision, code) {
  return decision?.reasonCodes?.includes(code)
}

function statusForDecision(decision, notice) {
  if (notice?.code === LIVE_REASON_CODES.NO_PENDING_PROPOSAL) return LIVE_STATUS.NO_PENDING_PROPOSAL
  if (!decision) return LIVE_STATUS.IDLE
  if (decision.decision === POLICY_DECISIONS.ALLOW) return LIVE_STATUS.ELIGIBLE_ONLY_NOT_EXECUTED
  if (decision.decision === POLICY_DECISIONS.DENY) return LIVE_STATUS.DENIED
  return LIVE_STATUS.CHALLENGE_REQUIRED
}

function publicDecision(decision, proposal, riskFindings) {
  if (!decision) return null
  return {
    decisionId: decision.decisionId,
    decision: decision.decision,
    eligibleForFutureGateway: isEligibleForFutureGateway(decision, { proposal, riskFindings }),
    reasonCodes: decision.reasonCodes,
    evidenceReferences: decision.evidenceReferences,
    riskFindingReferences: decision.riskFindingReferences,
    evaluatedPolicyVersion: decision.evaluatedPolicyVersion,
    evaluatedAt: decision.evaluatedAt,
    proposalRevision: decision.proposalRevision,
    stalePreviousDecision: decision.stalePreviousDecision,
    confirmationState: decision.confirmationState,
    actionState: decision.actionState,
  }
}

function publicProposal(proposal, beneficiaryResolution) {
  if (!proposal) return null
  return {
    id: proposal.id,
    revision: proposal.revision,
    state: proposal.state,
    actionType: proposal.actionType || null,
    amount: proposal.amount,
    amountText: amountLabel(proposal),
    beneficiary: proposal.beneficiary
      ? {
          id: proposal.beneficiary.id,
          displayName: proposal.beneficiary.displayName,
          status: proposal.beneficiary.status,
        }
      : null,
    beneficiaryText: beneficiaryLabel(proposal, beneficiaryResolution),
    beneficiaryResolution: beneficiaryResolution?.kind || (proposal.beneficiary ? 'RESOLVED' : 'MISSING'),
    source: proposal.source,
  }
}

function summarizeRisk(findings) {
  return {
    count: findings.length,
    signals: unique(findings.map((finding) => finding.signal)),
    findings: findings.map((finding, index) => ({
      id:
        finding.riskFindingId ||
        `risk_${stableFingerprint({
          index,
          signal: finding.signal,
          evidence: finding.evidence,
          reason: finding.reason,
        }).slice(0, 16)}`,
      signal: finding.signal,
      severity: finding.severity,
      confidence: finding.confidence,
      turnId: finding.evidence?.turnId || null,
      evidenceText: finding.evidence?.originalText || '',
      reason: finding.reason,
    })),
  }
}

function textFromTurn(turn) {
  return typeof turn?.originalText === 'string' ? turn.originalText : ''
}

function nowIso(now) {
  const value = now()
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.toISOString()
  return new Date(value).toISOString()
}

function eventTime(event, now) {
  if (typeof event?.timestamp === 'string' && event.timestamp) return event.timestamp
  return nowIso(now)
}

function initialConversationState() {
  return {
    assistantSpeaking: false,
    activeReplyId: null,
    lastReplyStatus: 'NONE',
    lastReplyInterrupted: false,
    interruptionCount: 0,
    lastInterruptionAt: null,
    lastEventType: null,
    lastEventAt: null,
  }
}

function publicConversation(conversation) {
  return {
    assistantSpeaking: conversation.assistantSpeaking,
    lastReplyStatus: conversation.lastReplyStatus,
    lastReplyInterrupted: conversation.lastReplyInterrupted,
    interruptionCount: conversation.interruptionCount,
    lastInterruptionAt: conversation.lastInterruptionAt,
    lastEventType: conversation.lastEventType,
    lastEventAt: conversation.lastEventAt,
  }
}

export class VoxGuardLiveCoordinator {
  constructor({ sessionId = 'local-session', now = () => new Date().toISOString() } = {}) {
    this.sessionId = sessionId
    this.now = now
    this.sentinel = new ConversationSentinel()
    this.turns = []
    this.lastUserTurn = null
    this.riskFindings = []
    this.currentProposal = null
    this.currentBeneficiaryResolution = null
    this.latestDecision = null
    this.latestNotice = null
    this.latestSpokenResponse = ''
    this.proposalCounter = 0
    this.lastHandledIntentTurnSequence = -1
    this.conversation = initialConversationState()
    this.processedFinalTranscriptIds = new Set()
    this.toolCallResultCache = new Map()
  }

  ingestTranscriptEvent(event) {
    if (event?.type !== 'transcript.user') return this.snapshot()
    const upstreamId = typeof event?.item_id === 'string' && event.item_id ? event.item_id : ''
    if (upstreamId && this.processedFinalTranscriptIds.has(upstreamId)) return this.snapshot()
    if (upstreamId) this.processedFinalTranscriptIds.add(upstreamId)

    const analysis = this.sentinel.ingestAssemblyAiFinalTranscript(event)
    this.turns = analysis.turns
    this.lastUserTurn = this.turns.at(-1) || null
    this.riskFindings = analysis.findings
    this.latestNotice = null

    if (this.currentProposal) {
      this.evaluateCurrentProposal()
    }

    return this.snapshot()
  }

  ingestConversationEvent(event) {
    const type = typeof event?.type === 'string' ? event.type : ''
    const at = eventTime(event, this.now)
    const replyId = typeof event?.reply_id === 'string' ? event.reply_id : null

    if (type === 'reply.started') {
      this.conversation.assistantSpeaking = true
      this.conversation.activeReplyId = replyId
      this.conversation.lastReplyStatus = 'SPEAKING'
      this.conversation.lastReplyInterrupted = false
    } else if (type === 'input.speech.started') {
      if (this.conversation.assistantSpeaking) {
        this.conversation.assistantSpeaking = false
        this.conversation.lastReplyStatus = 'INTERRUPTED'
        this.conversation.lastReplyInterrupted = true
        this.conversation.interruptionCount += 1
        this.conversation.lastInterruptionAt = at
      }
    } else if (type === 'reply.done') {
      const interrupted = event?.status === 'interrupted'
      this.conversation.assistantSpeaking = false
      if (interrupted) {
        if (!this.conversation.lastReplyInterrupted) {
          this.conversation.interruptionCount += 1
          this.conversation.lastInterruptionAt = at
        }
        this.conversation.lastReplyStatus = 'INTERRUPTED'
        this.conversation.lastReplyInterrupted = true
      } else {
        this.conversation.lastReplyStatus = 'COMPLETED'
        this.conversation.lastReplyInterrupted = false
      }
      this.conversation.activeReplyId = null
    }

    this.conversation.lastEventType = type || null
    this.conversation.lastEventAt = at
    return this.snapshot()
  }

  ingestIntentToolCall(toolCall) {
    const callId = typeof toolCall?.call_id === 'string' && toolCall.call_id ? toolCall.call_id : ''
    if (callId && this.toolCallResultCache.has(callId)) return this.toolCallResultCache.get(callId)
    const result = this.ingestFreshIntentToolCall(toolCall)
    if (callId) this.toolCallResultCache.set(callId, result)
    return result
  }

  ingestFreshIntentToolCall(toolCall) {
    const args = sanitizeIntentArguments(toolCall?.arguments)
    const intentType = String(args.intentType || INTENT_TYPES.MALFORMED).trim().toUpperCase()

    if (intentType === INTENT_TYPES.CONFIRMATION) {
      return this.handleConfirmation(args)
    }

    if (intentType === INTENT_TYPES.CORRECTION) {
      return this.handleCorrection(args)
    }

    if (intentType === INTENT_TYPES.UNSUPPORTED) {
      this.currentProposal = normalizeActionProposal(this.rawProposalFromArgs(args, {
        actionType: args.actionType || 'UNSUPPORTED_ACTION',
      }))
      this.currentBeneficiaryResolution = this.resolveBeneficiaryName(args.beneficiaryName)
      this.latestNotice = { code: LIVE_REASON_CODES.TOOL_ARGUMENTS_UNTRUSTED }
      this.evaluateCurrentProposal()
      this.markIntentTurnHandled()
      return this.resultForToolCall()
    }

    if (intentType === INTENT_TYPES.TRANSFER_REQUEST) {
      const actionType =
        args.actionType && args.actionType !== ACTION_TYPES.TRANSFER_MONEY
          ? args.actionType
          : ACTION_TYPES.TRANSFER_MONEY
      this.currentBeneficiaryResolution = this.resolveBeneficiaryName(args.beneficiaryName)
      this.currentProposal = normalizeActionProposal(this.rawProposalFromArgs(args, { actionType }))
      this.latestNotice = this.lastUserTurn
        ? { code: LIVE_REASON_CODES.TOOL_ARGUMENTS_UNTRUSTED }
        : { code: LIVE_REASON_CODES.FINAL_TRANSCRIPT_REQUIRED }
      this.evaluateCurrentProposal()
      this.markIntentTurnHandled()
      return this.resultForToolCall()
    }

    this.currentProposal = normalizeActionProposal(this.rawProposalFromArgs(args, { actionType: '' }))
    this.currentBeneficiaryResolution = this.resolveBeneficiaryName(args.beneficiaryName)
    this.latestNotice = { code: LIVE_REASON_CODES.MALFORMED_INTENT_OUTPUT }
    this.evaluateCurrentProposal()
    this.markIntentTurnHandled()
    return this.resultForToolCall()
  }

  snapshot() {
    const proposal = this.currentProposal ? normalizeActionProposal(this.currentProposal) : null
    const status = statusForDecision(this.latestDecision, this.latestNotice)
    return {
      sessionId: this.sessionId,
      status,
      turnCount: this.turns.length,
      lastUserText: textFromTurn(this.lastUserTurn),
      pendingChallenge: this.latestDecision?.decision === POLICY_DECISIONS.CHALLENGE,
      proposal: publicProposal(proposal, this.currentBeneficiaryResolution),
      decision: publicDecision(this.latestDecision, proposal, this.riskFindings),
      risk: summarizeRisk(this.riskFindings),
      notice: this.latestNotice,
      spokenResponse: this.latestSpokenResponse,
      conversation: publicConversation(this.conversation),
    }
  }

  trustedExecutionContext() {
    return {
      proposal: this.currentProposal ? normalizeActionProposal(this.currentProposal) : null,
      riskFindings: [...this.riskFindings],
      decision: this.latestDecision,
    }
  }

  reset() {
    this.sentinel.reset()
    this.turns = []
    this.lastUserTurn = null
    this.riskFindings = []
    this.currentProposal = null
    this.currentBeneficiaryResolution = null
    this.latestDecision = null
    this.latestNotice = null
    this.latestSpokenResponse = ''
    this.proposalCounter = 0
    this.lastHandledIntentTurnSequence = -1
    this.conversation = initialConversationState()
    this.processedFinalTranscriptIds.clear()
    this.toolCallResultCache.clear()
  }

  resultForToolCall({ suppressDecision = false, permitRefreshRequested = false } = {}) {
    const snapshot = this.snapshot()
    const decision = suppressDecision ? null : snapshot.decision
    const responseId = `voxguard_response_${stableFingerprint({
      sessionId: this.sessionId,
      turnId: this.lastUserTurn?.turnId || null,
      proposalId: snapshot.proposal?.id || null,
      proposalRevision: snapshot.proposal?.revision || null,
      decisionId: decision?.decisionId || null,
      notice: snapshot.notice?.code || null,
      spokenResponse: snapshot.spokenResponse,
    }).slice(0, 16)}`
    return {
      snapshot,
      permitRefreshRequested,
      toolResult: {
        type: 'VOXGUARD_SECURITY_DECISION',
        responseId,
        status: snapshot.status,
        decision: decision?.decision || 'NO_DECISION',
        eligibleForFutureGateway: decision?.eligibleForFutureGateway === true,
        spokenResponse: snapshot.spokenResponse,
        reasonCodes: decision?.reasonCodes || [snapshot.notice?.code].filter(Boolean),
        proposal: suppressDecision ? null : snapshot.proposal,
        risk: snapshot.risk,
      },
    }
  }

  handleConfirmation(args) {
    if (!this.currentProposal) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_PENDING_CHALLENGE }
      this.latestSpokenResponse =
        'I need a specific pending transfer before that confirmation can matter. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (args.confirmation !== true) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_EXPLICIT_CONFIRMATION }
      this.latestSpokenResponse = 'I did not hear a clear confirmation. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (!this.hasFreshFinalizedTurn()) {
      this.latestNotice = { code: LIVE_REASON_CODES.FINAL_TRANSCRIPT_REQUIRED }
      this.latestSpokenResponse =
        'I need the finalized confirmation transcript before that can matter. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (
      this.latestDecision?.decision !== POLICY_DECISIONS.CHALLENGE &&
      this.latestDecision?.decision !== POLICY_DECISIONS.ALLOW
    ) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_PENDING_CHALLENGE }
      this.latestSpokenResponse =
        'I need a specific pending transfer before that confirmation can matter. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    let proposal = normalizeActionProposal(this.currentProposal)
    const confirmationEvidence = this.evidenceFromLastTurn(
      EVIDENCE_TYPES.CONFIRMATION,
      `${proposal.id}_r${proposal.revision}_confirmation`
    )
    for (const field of Object.values(CONFIRMATION_FIELDS)) {
      proposal = withFieldConfirmation(proposal, field, confirmationEvidence)
    }

    this.currentProposal = proposal
    this.latestNotice = null
    this.evaluateCurrentProposal()
    this.markIntentTurnHandled()
    return this.resultForToolCall({
      permitRefreshRequested: this.latestDecision?.decision === POLICY_DECISIONS.ALLOW,
    })
  }

  handleCorrection(args) {
    if (!this.currentProposal) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_PENDING_PROPOSAL }
      this.latestSpokenResponse =
        'I need a pending transfer before I can apply a correction. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (!this.hasFreshFinalizedTurn()) {
      this.latestNotice = { code: LIVE_REASON_CODES.FINAL_TRANSCRIPT_REQUIRED }
      this.latestSpokenResponse =
        'I need the finalized correction transcript before that can matter. No money has been moved.'
      return this.resultForToolCall({ suppressDecision: true })
    }

    const existing = normalizeActionProposal(this.currentProposal)
    const correctedBeneficiary = this.resolveBeneficiaryName(args.beneficiaryName)
    const inferredField = args.correctionField || (args.amountMinor != null ? 'amount' : 'beneficiary')
    const correctAmount = inferredField === 'amount' || inferredField === 'both'
    const correctBeneficiary = inferredField === 'beneficiary' || inferredField === 'both'
    const changes = {
      evidence: {
        correction: this.evidenceFromLastTurn(EVIDENCE_TYPES.CORRECTION, `${existing.id}_correction`),
      },
      updatedAt: this.now(),
    }

    if (correctAmount && Number.isSafeInteger(args.amountMinor)) {
      changes.amount = moneyFromArgs(args, existing.amount?.currency)
      changes.evidence.amount = this.evidenceFromLastTurn(EVIDENCE_TYPES.AMOUNT, `${existing.id}_amount_correction`)
      if (changes.amount?.currency) {
        changes.evidence.currency = this.evidenceFromLastTurn(
          EVIDENCE_TYPES.CURRENCY,
          `${existing.id}_currency_correction`
        )
      }
    }

    if (correctBeneficiary && args.beneficiaryName) {
      this.currentBeneficiaryResolution = correctedBeneficiary
      if (correctedBeneficiary.kind === 'RESOLVED') {
        changes.beneficiary = null
        changes.beneficiaryId = correctedBeneficiary.beneficiary.id
      } else if (correctedBeneficiary.kind === 'UNKNOWN') {
        changes.beneficiary = correctedBeneficiary.beneficiary
        changes.beneficiaryId = ''
      } else {
        changes.beneficiary = null
        changes.beneficiaryId = ''
      }
      changes.evidence.beneficiary = this.evidenceFromLastTurn(
        EVIDENCE_TYPES.BENEFICIARY,
        `${existing.id}_beneficiary_correction`
      )
    }

    this.currentProposal = reviseActionProposal(existing, changes)
    this.latestNotice = { code: LIVE_REASON_CODES.TOOL_ARGUMENTS_UNTRUSTED }
    this.evaluateCurrentProposal()
    this.markIntentTurnHandled()
    return this.resultForToolCall()
  }

  evaluateCurrentProposal() {
    const proposal = normalizeActionProposal(this.currentProposal)
    const previousDecision = this.latestDecision
    this.latestDecision = evaluateActionPolicy({
      proposal,
      riskFindings: this.riskFindings,
      previousDecision,
      now: this.now(),
    })
    this.latestSpokenResponse = this.spokenResponseForDecision(proposal, this.latestDecision)
    this.currentProposal = proposal
  }

  rawProposalFromArgs(args, { actionType }) {
    const amount = moneyFromArgs(args)
    const beneficiaryResolution = this.currentBeneficiaryResolution || this.resolveBeneficiaryName(args.beneficiaryName)
    const raw = {
      id: this.nextProposalId(),
      actionType,
      source: 'UNTRUSTED_ASSEMBLYAI_TOOL',
      revision: 1,
      state: ACTION_STATES.CHALLENGED,
      createdAt: this.now(),
      evidence: {
        actionRequest: this.evidenceFromLastTurn(EVIDENCE_TYPES.ACTION_REQUEST, 'action_request'),
      },
    }

    if (amount) {
      raw.amount = amount
      raw.evidence.amount = this.evidenceFromLastTurn(EVIDENCE_TYPES.AMOUNT, 'amount')
      if (amount.currency) raw.evidence.currency = this.evidenceFromLastTurn(EVIDENCE_TYPES.CURRENCY, 'currency')
    }

    if (beneficiaryResolution.kind === 'RESOLVED') {
      raw.beneficiaryId = beneficiaryResolution.beneficiary.id
      raw.evidence.beneficiary = this.evidenceFromLastTurn(EVIDENCE_TYPES.BENEFICIARY, 'beneficiary')
    } else if (beneficiaryResolution.kind === 'UNKNOWN') {
      raw.beneficiary = beneficiaryResolution.beneficiary
      raw.evidence.beneficiary = this.evidenceFromLastTurn(EVIDENCE_TYPES.BENEFICIARY, 'beneficiary')
    } else if (beneficiaryResolution.kind === 'AMBIGUOUS') {
      raw.evidence.beneficiary = this.evidenceFromLastTurn(EVIDENCE_TYPES.BENEFICIARY, 'beneficiary')
    }

    return raw
  }

  nextProposalId() {
    this.proposalCounter += 1
    return `live_${safeIdentifier(this.sessionId)}_${String(this.proposalCounter).padStart(4, '0')}`
  }

  hasFreshFinalizedTurn() {
    return this.lastUserTurn && this.lastUserTurn.sequence > this.lastHandledIntentTurnSequence
  }

  markIntentTurnHandled() {
    if (this.lastUserTurn) this.lastHandledIntentTurnSequence = this.lastUserTurn.sequence
  }

  evidenceFromLastTurn(evidenceType, suffix) {
    if (!this.lastUserTurn) return null
    const evidenceId = `evidence_${safeIdentifier(this.sessionId)}_${safeIdentifier(suffix)}_${this.lastUserTurn.sequence}`
    return {
      evidenceId,
      evidenceType,
      turnId: this.lastUserTurn.turnId,
      speaker: this.lastUserTurn.speaker,
      originalText: this.lastUserTurn.originalText,
      normalizedText: this.lastUserTurn.normalizedText || normalizeText(this.lastUserTurn.originalText),
      timestamp: this.lastUserTurn.timestamp ?? this.now(),
    }
  }

  resolveBeneficiaryName(input) {
    const raw = typeof input === 'string' ? input.trim() : ''
    const normalized = normalizeName(raw)
    if (!normalized) return { kind: 'MISSING', input: raw }
    if (normalized.length < 3) return { kind: 'AMBIGUOUS', input: raw, matches: DEMO_BENEFICIARIES }

    const tokens = normalized.split(' ').filter(Boolean)
    const matches = DEMO_BENEFICIARIES.filter((beneficiary) => {
      const candidate = normalizeName(beneficiary.displayName)
      return tokens.every((token) =>
        candidate
          .split(' ')
          .some((candidateToken) => candidateToken === token || candidateToken.startsWith(token))
      )
    })

    if (matches.length === 1) return { kind: 'RESOLVED', input: raw, beneficiary: matches[0] }
    if (matches.length > 1) return { kind: 'AMBIGUOUS', input: raw, matches }

    return {
      kind: 'UNKNOWN',
      input: raw,
      beneficiary: {
        id: `unknown_${stableFingerprint(normalized).slice(0, 16)}`,
        displayName: raw,
        status: BENEFICIARY_STATUS.UNKNOWN_BENEFICIARY,
      },
    }
  }

  spokenResponseForDecision(proposal, decision) {
    if (decision.decision === POLICY_DECISIONS.ALLOW) {
      return 'The transfer is authorized for this demo. Review it before execution. No money has been moved.'
    }

    if (decision.decision === POLICY_DECISIONS.DENY) {
      if (hasReason(decision, REASON_CODES.SAFE_ACCOUNT_PATTERN)) {
        return "I won't allow that transfer to proceed. You described pressure to move money, so verify through your bank's official channel."
      }
      if (hasReason(decision, REASON_CODES.CREDENTIAL_SOLICITATION_CONTEXT)) {
        return "I won't allow that transfer to proceed. You described a request for a secret code or credential."
      }
      if (hasReason(decision, REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)) {
        return "I won't allow that transfer to proceed. You described a risky pressure context, so verify through your bank's official channel."
      }
      if (hasReason(decision, REASON_CODES.UNSUPPORTED_ACTION)) {
        return 'I can only evaluate demo money transfers right now. No money has been moved.'
      }
      if (hasReason(decision, REASON_CODES.INVALID_AMOUNT)) {
        return "I won't allow that transfer to proceed. The amount is not valid."
      }
      return "I won't allow that transfer to proceed based on the current safety context."
    }

    if (this.currentBeneficiaryResolution?.kind === 'AMBIGUOUS') {
      return 'Which demo beneficiary did you mean? No money has been moved.'
    }
    if (this.currentBeneficiaryResolution?.kind === 'UNKNOWN') {
      return 'I could not match that beneficiary to the demo list. No money has been moved.'
    }
    if (hasReason(decision, REASON_CODES.MISSING_AMOUNT) || hasReason(decision, REASON_CODES.MISSING_CURRENCY)) {
      return 'What amount should I evaluate for that transfer? No money has been moved.'
    }
    if (hasReason(decision, REASON_CODES.MISSING_BENEFICIARY)) {
      return 'Which demo beneficiary should I evaluate for that transfer? No money has been moved.'
    }

    return `Please confirm: send ${amountLabel(proposal)} to ${beneficiaryLabel(
      proposal,
      this.currentBeneficiaryResolution
    )}? No money has been moved.`
  }
}

export function createVoxGuardLiveCoordinator(options) {
  return new VoxGuardLiveCoordinator(options)
}
