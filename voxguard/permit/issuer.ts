import {
  ACTION_TYPES,
  POLICY_DECISIONS,
  POLICY_VERSION,
  evaluateActionPolicy,
  isEligibleForFutureGateway,
  isTrustedPolicyDecisionRecord,
  normalizeActionProposal,
} from '../firewall/index.ts'
import { adaptRiskFindings } from '../firewall/risk-adapter.ts'
import { shortFingerprint } from '../firewall/evidence.ts'
import { randomNonce, randomSecret, signPermitPayload } from './crypto.ts'
import {
  AUDIT_EVENTS,
  PERMIT_REASONS,
  PERMIT_STATUS,
  PERMIT_TYPES,
  PERMIT_VERSION,
} from './taxonomy.ts'

const DEFAULT_TTL_MS = 30_000

function toMillis(value) {
  const millis = Date.parse(value)
  return Number.isFinite(millis) ? millis : NaN
}

function nowIso(now) {
  const value = now()
  if (typeof value === 'string') return value
  if (value instanceof Date) return value.toISOString()
  return new Date(value).toISOString()
}

function reject(reasonCodes, auditLog, details = {}) {
  const reasons = Array.isArray(reasonCodes) ? reasonCodes : [reasonCodes]
  auditLog?.record(AUDIT_EVENTS.PERMIT_REJECTED, { reasonCodes: reasons, ...details })
  return Object.freeze({
    status: PERMIT_STATUS.REJECTED,
    reasonCodes: reasons,
    permit: null,
  })
}

function requiredDecisionFields(decision) {
  return [
    'decisionId',
    'actionProposalId',
    'proposalRevision',
    'decision',
    'eligibleForFutureGateway',
    'evaluatedPolicyVersion',
    'proposalFingerprint',
    'securityContextFingerprint',
  ].every((field) => Object.hasOwn(decision, field))
}

function decisionMatchesRecomputed(decision, recomputed) {
  return (
    decision.decisionId === recomputed.decisionId &&
    decision.actionProposalId === recomputed.actionProposalId &&
    decision.proposalRevision === recomputed.proposalRevision &&
    decision.decision === recomputed.decision &&
    decision.evaluatedPolicyVersion === recomputed.evaluatedPolicyVersion &&
    decision.proposalFingerprint === recomputed.proposalFingerprint &&
    decision.securityContextFingerprint === recomputed.securityContextFingerprint
  )
}

function scopeFrom(proposal, decision, issuedAt, expiresAt, nonce) {
  return {
    type: PERMIT_TYPES.EXECUTION_PERMIT,
    version: PERMIT_VERSION,
    permitId: `permit_${shortFingerprint({ nonce, proposalId: proposal.id, decisionId: decision.decisionId })}`,
    nonce,
    actionType: proposal.actionType,
    proposalId: proposal.id,
    proposalRevision: proposal.revision,
    proposalFingerprint: proposal.proposalFingerprint,
    amountMinor: proposal.amount?.amountMinor,
    currency: proposal.amount?.currency,
    beneficiaryId: proposal.beneficiary?.id,
    policyDecisionId: decision.decisionId,
    policyVersion: decision.evaluatedPolicyVersion,
    securityContextFingerprint: decision.securityContextFingerprint,
    issuedAt,
    expiresAt,
  }
}

export function createExecutionPermitIssuer({
  signingSecret = randomSecret(),
  now = () => new Date().toISOString(),
  ttlMs = DEFAULT_TTL_MS,
  nonceSource = randomNonce,
  auditLog = null,
} = {}) {
  function issuePermit({ proposal: proposalInput, riskFindings = [], decision }: { proposal?: any; riskFindings?: any[]; decision?: any } = {}) {
    if (!decision || typeof decision !== 'object' || Array.isArray(decision)) {
      return reject(PERMIT_REASONS.MISSING_DECISION, auditLog)
    }
    if (!requiredDecisionFields(decision)) {
      return reject(PERMIT_REASONS.MALFORMED_DECISION, auditLog, { decisionId: decision.decisionId })
    }

    const proposal = normalizeActionProposal(proposalInput)
    const risk = adaptRiskFindings(riskFindings)
    const recomputed = evaluateActionPolicy({ proposal, riskFindings, now: nowIso(now) })

    if (decision.decision === POLICY_DECISIONS.CHALLENGE) {
      return reject(PERMIT_REASONS.CHALLENGE_DECISION, auditLog, { decisionId: decision.decisionId })
    }
    if (decision.decision === POLICY_DECISIONS.DENY) {
      return reject(PERMIT_REASONS.DENY_DECISION, auditLog, { decisionId: decision.decisionId })
    }
    if (decision.decision !== POLICY_DECISIONS.ALLOW) {
      return reject(PERMIT_REASONS.INVALID_AUTHORIZATION_STATE, auditLog, { decisionId: decision.decisionId })
    }
    if (!isTrustedPolicyDecisionRecord(decision)) {
      return reject(PERMIT_REASONS.FABRICATED_OR_UNTRUSTED_DECISION, auditLog, {
        decisionId: decision.decisionId,
      })
    }
    if (!isEligibleForFutureGateway(decision, { proposal, riskFindings })) {
      return reject(PERMIT_REASONS.STALE_ALLOW_DECISION, auditLog, { decisionId: decision.decisionId })
    }
    if (!decisionMatchesRecomputed(decision, recomputed)) {
      return reject(PERMIT_REASONS.FABRICATED_OR_UNTRUSTED_DECISION, auditLog, {
        decisionId: decision.decisionId,
      })
    }
    if (proposal.actionType !== ACTION_TYPES.TRANSFER_MONEY) {
      return reject(PERMIT_REASONS.UNSUPPORTED_ACTION, auditLog, { actionType: proposal.actionType })
    }
    if (decision.evaluatedPolicyVersion !== POLICY_VERSION) {
      return reject(PERMIT_REASONS.POLICY_VERSION_MISMATCH, auditLog, {
        policyVersion: decision.evaluatedPolicyVersion,
      })
    }
    if (decision.securityContextFingerprint !== risk.securityContextFingerprint) {
      return reject(PERMIT_REASONS.SECURITY_CONTEXT_CHANGED, auditLog, { decisionId: decision.decisionId })
    }

    const issuedAt = nowIso(now)
    const expiresAt = new Date(toMillis(issuedAt) + ttlMs).toISOString()
    const payload = scopeFrom(proposal, decision, issuedAt, expiresAt, nonceSource())
    const permit = Object.freeze({
      payload: Object.freeze(payload),
      signature: signPermitPayload(payload, signingSecret),
    })

    auditLog?.record(AUDIT_EVENTS.PERMIT_ISSUED, {
      permitId: payload.permitId,
      proposalId: payload.proposalId,
      proposalRevision: payload.proposalRevision,
      policyDecisionId: payload.policyDecisionId,
      securityContextFingerprint: payload.securityContextFingerprint,
      expiresAt,
    })

    return Object.freeze({
      status: PERMIT_STATUS.ISSUED,
      reasonCodes: [],
      permit,
    })
  }

  function signingSecretFingerprint() {
    return `secret_${shortFingerprint({ signingSecret })}`
  }

  return Object.freeze({
    issuePermit,
    signingSecretFingerprint,
  })
}

export function redactPermit(permit) {
  const payload = permit?.payload
  if (!payload) return null
  return {
    type: payload.type,
    version: payload.version,
    permitId: payload.permitId,
    actionType: payload.actionType,
    proposalId: payload.proposalId,
    proposalRevision: payload.proposalRevision,
    amountMinor: payload.amountMinor,
    currency: payload.currency,
    beneficiaryId: payload.beneficiaryId,
    policyDecisionId: payload.policyDecisionId,
    policyVersion: payload.policyVersion,
    issuedAt: payload.issuedAt,
    expiresAt: payload.expiresAt,
    signature: '<hidden>',
  }
}
