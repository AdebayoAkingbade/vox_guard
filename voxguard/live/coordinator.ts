import type { ProposalInput } from '../types.ts'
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
} from '../firewall/index.ts'
import { ConversationSentinel, normalizeText } from '../risk/index.ts'
import {
  LANGUAGE_IDS,
  RESPONSE_LANGUAGE_PREFERENCES,
  warningForSecurityConcept,
} from '../language/index.ts'
import { sanitizeIntentArguments } from './intent-tool.ts'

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
  UNCERTAIN_TRANSCRIPT_LANGUAGE: 'UNCERTAIN_TRANSCRIPT_LANGUAGE',
})

const INTENT_TYPES = Object.freeze({
  TRANSFER_REQUEST: 'TRANSFER_REQUEST',
  CORRECTION: 'CORRECTION',
  CONFIRMATION: 'CONFIRMATION',
  UNSUPPORTED: 'UNSUPPORTED',
  MALFORMED: 'MALFORMED',
})

const ALLOWED_BENEFICIARY_NAME_CHARS = /[^a-z0-9 ]+/g
const UNSUPPORTED_CONFIRMATION_SCRIPT = /[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u
const EXPLICIT_CONFIRMATION_TEXT =
  /\b(?:yes|yeah|yep|ok|okay|correct|confirm|confirmed|continue|proceed|go ahead|send it|do it|sure|oya)\b/i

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

function hasUnsupportedConfirmationScript(text) {
  return UNSUPPORTED_CONFIRMATION_SCRIPT.test(String(text || ''))
}

function hasExplicitConfirmationText(text) {
  return EXPLICIT_CONFIRMATION_TEXT.test(String(text || ''))
}

function isPidginResponse(language) {
  return (
    language?.responseLanguage === RESPONSE_LANGUAGE_PREFERENCES.PIDGIN ||
    language?.primaryLanguage === LANGUAGE_IDS.NIGERIAN_PIDGIN
  )
}

function noMoneyMoved(language) {
  return isPidginResponse(language) ? 'No money don move.' : 'No money has been moved.'
}

function localizedResponse(language, key, values: Record<string, any> = {}) {
  const pidgin = isPidginResponse(language)
  const amount = values.amount || 'unresolved amount'
  const beneficiary = values.beneficiary || 'unresolved beneficiary'

  if (pidgin) {
    switch (key) {
      case 'pending_confirmation':
        return `I need one pending transfer before that confirmation fit matter. ${noMoneyMoved(language)}`
      case 'unclear_confirmation':
        return `I no hear clear confirmation. ${noMoneyMoved(language)}`
      case 'uncertain_transcript_language':
        return `I no fit safely read that confirmation. Talk am again for supported language. ${noMoneyMoved(language)}`
      case 'final_confirmation_required':
        return `I need the final confirmation transcript before that fit matter. ${noMoneyMoved(language)}`
      case 'pending_correction':
        return `I need one pending transfer before I fit apply correction. ${noMoneyMoved(language)}`
      case 'final_correction_required':
        return `I need the final correction transcript before that fit matter. ${noMoneyMoved(language)}`
      case 'allow':
        return `This demo transfer dey authorized. Review am before execution. ${noMoneyMoved(language)}`
      case 'credential_deny':
        return `${warningForSecurityConcept('OTP_SOLICITATION', RESPONSE_LANGUAGE_PREFERENCES.PIDGIN)} I hear say dem ask for secret code or credential. ${noMoneyMoved(language)}`
      case 'social_deny':
        return `I no go allow that transfer. You described risky pressure, so confirm through your bank official channel.`
      case 'unsupported_action':
        return `I fit only check demo money transfer right now. ${noMoneyMoved(language)}`
      case 'invalid_amount':
        return `I no go allow that transfer. The amount no valid.`
      case 'generic_deny':
        return `I no go allow that transfer with this safety context.`
      case 'ambiguous_beneficiary':
        return `Which demo beneficiary you mean? ${noMoneyMoved(language)}`
      case 'unknown_beneficiary':
        return `I no match that beneficiary with the demo list. ${noMoneyMoved(language)}`
      case 'missing_amount':
        return `How much should I check for that transfer? ${noMoneyMoved(language)}`
      case 'missing_beneficiary':
        return `Which demo beneficiary should I check for that transfer? ${noMoneyMoved(language)}`
      case 'challenge':
        return `Please confirm: send ${amount} to ${beneficiary}? ${noMoneyMoved(language)}`
      default:
        return noMoneyMoved(language)
    }
  }

  switch (key) {
    case 'pending_confirmation':
      return 'I need a specific pending transfer before that confirmation can matter. No money has been moved.'
    case 'unclear_confirmation':
      return 'I did not hear a clear confirmation. No money has been moved.'
    case 'uncertain_transcript_language':
      return 'I could not safely read that confirmation transcript. Please repeat it in a supported language. No money has been moved.'
    case 'final_confirmation_required':
      return 'I need the finalized confirmation transcript before that can matter. No money has been moved.'
    case 'pending_correction':
      return 'I need a pending transfer before I can apply a correction. No money has been moved.'
    case 'final_correction_required':
      return 'I need the finalized correction transcript before that can matter. No money has been moved.'
    case 'allow':
      return 'The transfer is authorized for this demo. Review it before execution. No money has been moved.'
    case 'credential_deny':
      return `${warningForSecurityConcept('OTP_SOLICITATION', RESPONSE_LANGUAGE_PREFERENCES.ENGLISH)} I heard a request for a secret code or credential. No money has been moved.`
    case 'social_deny':
      return "I won't allow that transfer to proceed. You described a risky pressure context, so verify through your bank's official channel."
    case 'unsupported_action':
      return 'I can only evaluate demo money transfers right now. No money has been moved.'
    case 'invalid_amount':
      return "I won't allow that transfer to proceed. The amount is not valid."
    case 'generic_deny':
      return "I won't allow that transfer to proceed based on the current safety context."
    case 'ambiguous_beneficiary':
      return 'Which demo beneficiary did you mean? No money has been moved.'
    case 'unknown_beneficiary':
      return 'I could not match that beneficiary to the demo list. No money has been moved.'
    case 'missing_amount':
      return 'What amount should I evaluate for that transfer? No money has been moved.'
    case 'missing_beneficiary':
      return 'Which demo beneficiary should I evaluate for that transfer? No money has been moved.'
    case 'challenge':
      return `Please confirm: send ${amount} to ${beneficiary}? No money has been moved.`
    default:
      return noMoneyMoved(language)
  }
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

function initialLanguageState() {
  return {
    detectedLanguages: [LANGUAGE_IDS.ENGLISH],
    primaryLanguage: LANGUAGE_IDS.ENGLISH,
    primaryLanguageName: 'English',
    codeSwitched: false,
    validationStatus: 'NATIVE_REVIEWED',
    responseLanguagePreference: RESPONSE_LANGUAGE_PREFERENCES.AUTO,
    responseLanguage: RESPONSE_LANGUAGE_PREFERENCES.ENGLISH,
    sttLanguage: 'UNKNOWN',
    displayName: 'English',
    securityConcepts: [],
  }
}

function publicLanguage(language) {
  const state = language || initialLanguageState()
  return {
    detectedLanguages: state.detectedLanguages || [LANGUAGE_IDS.ENGLISH],
    primaryLanguage: state.primaryLanguage || LANGUAGE_IDS.ENGLISH,
    primaryLanguageName: state.primaryLanguageName || 'English',
    codeSwitched: state.codeSwitched === true,
    validationStatus: state.validationStatus || 'REVIEW_REQUIRED',
    responseLanguagePreference: state.responseLanguagePreference || RESPONSE_LANGUAGE_PREFERENCES.AUTO,
    responseLanguage: state.responseLanguage || RESPONSE_LANGUAGE_PREFERENCES.ENGLISH,
    sttLanguage: state.sttLanguage || 'UNKNOWN',
    displayName: state.displayName || state.primaryLanguageName || 'English',
    securityConcepts: state.securityConcepts || [],
  }
}

export class VoxGuardLiveCoordinator {
  sessionId: string
  now: () => string
  sentinel: ConversationSentinel
  turns: any[]
  lastUserTurn: any
  riskFindings: any[]
  currentProposal: any
  currentBeneficiaryResolution: any
  latestDecision: any
  latestNotice: any
  latestSpokenResponse: string
  proposalCounter: number
  lastHandledIntentTurnSequence: number
  conversation: any
  processedFinalTranscriptIds: Set<string>
  toolCallResultCache: Map<string, any>
  language: any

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
    this.language = initialLanguageState()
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
    this.language = analysis.language || this.language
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
      language: publicLanguage(this.language),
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
    this.language = initialLanguageState()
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
        responseLanguage: snapshot.language.responseLanguage,
        detectedLanguage: snapshot.language.displayName,
        codeSwitched: snapshot.language.codeSwitched,
        sttLanguage: snapshot.language.sttLanguage || 'UNKNOWN',
        reasonCodes: decision?.reasonCodes || [snapshot.notice?.code].filter(Boolean),
        proposal: suppressDecision ? null : snapshot.proposal,
        risk: snapshot.risk,
      },
    }
  }

  handleConfirmation(args) {
    if (!this.currentProposal) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_PENDING_CHALLENGE }
      this.latestSpokenResponse = localizedResponse(this.language, 'pending_confirmation')
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (args.confirmation !== true) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_EXPLICIT_CONFIRMATION }
      this.latestSpokenResponse = localizedResponse(this.language, 'unclear_confirmation')
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (!this.hasFreshFinalizedTurn()) {
      this.latestNotice = { code: LIVE_REASON_CODES.FINAL_TRANSCRIPT_REQUIRED }
      this.latestSpokenResponse = localizedResponse(this.language, 'final_confirmation_required')
      return this.resultForToolCall({ suppressDecision: true })
    }

    const latestText = textFromTurn(this.lastUserTurn)
    if (hasUnsupportedConfirmationScript(latestText)) {
      this.latestNotice = { code: LIVE_REASON_CODES.UNCERTAIN_TRANSCRIPT_LANGUAGE }
      this.latestSpokenResponse = localizedResponse(this.language, 'uncertain_transcript_language')
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (!hasExplicitConfirmationText(latestText)) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_EXPLICIT_CONFIRMATION }
      this.latestSpokenResponse = localizedResponse(this.language, 'unclear_confirmation')
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (
      this.latestDecision?.decision !== POLICY_DECISIONS.CHALLENGE &&
      this.latestDecision?.decision !== POLICY_DECISIONS.ALLOW
    ) {
      this.latestNotice = { code: LIVE_REASON_CODES.NO_PENDING_CHALLENGE }
      this.latestSpokenResponse = localizedResponse(this.language, 'pending_confirmation')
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
      this.latestSpokenResponse = localizedResponse(this.language, 'pending_correction')
      return this.resultForToolCall({ suppressDecision: true })
    }

    if (!this.hasFreshFinalizedTurn()) {
      this.latestNotice = { code: LIVE_REASON_CODES.FINAL_TRANSCRIPT_REQUIRED }
      this.latestSpokenResponse = localizedResponse(this.language, 'final_correction_required')
      return this.resultForToolCall({ suppressDecision: true })
    }

    const existing = normalizeActionProposal(this.currentProposal)
    const correctedBeneficiary = this.resolveBeneficiaryName(args.beneficiaryName)
    const inferredField = args.correctionField || (args.amountMinor != null ? 'amount' : 'beneficiary')
    const correctAmount = inferredField === 'amount' || inferredField === 'both'
    const correctBeneficiary = inferredField === 'beneficiary' || inferredField === 'both'
    const changes: ProposalInput = {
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
    const raw: ProposalInput = {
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
      return localizedResponse(this.language, 'allow')
    }

    if (decision.decision === POLICY_DECISIONS.DENY) {
      if (hasReason(decision, REASON_CODES.SAFE_ACCOUNT_PATTERN)) {
        return `${warningForSecurityConcept(
          'SAFE_ACCOUNT_TRANSFER',
          this.language?.responseLanguage || this.language?.primaryLanguage
        )} ${noMoneyMoved(this.language)}`
      }
      if (hasReason(decision, REASON_CODES.CREDENTIAL_SOLICITATION_CONTEXT)) {
        return localizedResponse(this.language, 'credential_deny')
      }
      if (hasReason(decision, REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)) {
        return localizedResponse(this.language, 'social_deny')
      }
      if (hasReason(decision, REASON_CODES.UNSUPPORTED_ACTION)) {
        return localizedResponse(this.language, 'unsupported_action')
      }
      if (hasReason(decision, REASON_CODES.INVALID_AMOUNT)) {
        return localizedResponse(this.language, 'invalid_amount')
      }
      return localizedResponse(this.language, 'generic_deny')
    }

    if (this.currentBeneficiaryResolution?.kind === 'AMBIGUOUS') {
      return localizedResponse(this.language, 'ambiguous_beneficiary')
    }
    if (this.currentBeneficiaryResolution?.kind === 'UNKNOWN') {
      return localizedResponse(this.language, 'unknown_beneficiary')
    }
    if (hasReason(decision, REASON_CODES.MISSING_AMOUNT) || hasReason(decision, REASON_CODES.MISSING_CURRENCY)) {
      return localizedResponse(this.language, 'missing_amount')
    }
    if (hasReason(decision, REASON_CODES.MISSING_BENEFICIARY)) {
      return localizedResponse(this.language, 'missing_beneficiary')
    }

    return localizedResponse(this.language, 'challenge', {
      amount: amountLabel(proposal),
      beneficiary: beneficiaryLabel(proposal, this.currentBeneficiaryResolution),
    })
  }
}

export function createVoxGuardLiveCoordinator(options) {
  return new VoxGuardLiveCoordinator(options)
}
