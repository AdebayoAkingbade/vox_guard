import type { PolicyContext } from '../types.ts'
import { adaptRiskFindings } from './risk-adapter.ts'
import { evidenceReference, shortFingerprint, stableFingerprint } from './evidence.ts'
import { normalizeActionProposal } from './proposal.ts'
import {
  ACTION_TYPES,
  BENEFICIARY_STATUS,
  CONFIRMATION_FIELDS,
  POLICY_DECISIONS,
  POLICY_VERSION,
  REASON_CODES,
} from './taxonomy.ts'

const TRUSTED_POLICY_DECISIONS = new WeakSet()

function unique(items) {
  return [...new Set(items.filter(Boolean))]
}

function hasAny(items, candidates) {
  return candidates.some((candidate) => items.includes(candidate))
}

function requiredEvidenceMissing(proposal) {
  return ['actionRequest', 'amount', 'currency', 'beneficiary'].filter(
    (field) => !evidenceReference(proposal.evidence[field])
  )
}

function confirmationProblemReason(field) {
  return field === CONFIRMATION_FIELDS.AMOUNT
    ? REASON_CODES.AMOUNT_REQUIRES_CONFIRMATION
    : REASON_CODES.BENEFICIARY_REQUIRES_CONFIRMATION
}

function correctedReason(field) {
  return field === CONFIRMATION_FIELDS.AMOUNT
    ? REASON_CODES.CORRECTED_AMOUNT_REQUIRES_RECONFIRMATION
    : REASON_CODES.CORRECTED_BENEFICIARY_REQUIRES_RECONFIRMATION
}

function confirmationStatus(proposal, field) {
  const expected = proposal.fieldFingerprints[field]
  const confirmations = proposal.confirmations.filter((confirmation) => confirmation.field === field)
  const reasons = []
  if (!expected || !confirmations.length) {
    reasons.push(confirmationProblemReason(field))
    if (
      field === CONFIRMATION_FIELDS.BENEFICIARY &&
      proposal.beneficiary?.status === BENEFICIARY_STATUS.NEW_BENEFICIARY
    ) {
      reasons.push(REASON_CODES.NEW_BENEFICIARY_REQUIRES_CONFIRMATION)
    }
    return { valid: false, reasons }
  }

  for (const confirmation of confirmations) {
    if (confirmation.proposalId !== proposal.id) {
      reasons.push(REASON_CODES.CONFIRMATION_FROM_ANOTHER_PROPOSAL, REASON_CODES.STALE_CONFIRMATION)
      continue
    }
    if (confirmation.proposalRevision !== proposal.revision) {
      reasons.push(
        REASON_CODES.CONFIRMATION_REVISION_MISMATCH,
        REASON_CODES.STALE_CONFIRMATION,
        correctedReason(field)
      )
      continue
    }
    if (confirmation.valueFingerprint !== expected) {
      reasons.push(REASON_CODES.STALE_CONFIRMATION, correctedReason(field))
      continue
    }
    return { valid: true, reasons: [] }
  }

  if (!reasons.length) reasons.push(confirmationProblemReason(field))
  return { valid: false, reasons: unique(reasons) }
}

function confirmationSummary(proposal) {
  return Object.fromEntries(
    Object.values(CONFIRMATION_FIELDS).map((field) => {
      const status = confirmationStatus(proposal, field)
      return [field, { valid: status.valid, reasons: status.reasons }]
    })
  )
}

function evidenceReferences(proposal) {
  return Object.fromEntries(
    Object.entries(proposal.evidence).map(([field, evidence]) => [field, evidenceReference(evidence)])
  )
}

function currentContext(proposalInput, riskFindings) {
  const proposal = normalizeActionProposal(proposalInput)
  const risk = adaptRiskFindings(riskFindings)
  return {
    proposal,
    risk,
    proposalFingerprint: proposal.proposalFingerprint,
    securityContextFingerprint: risk.securityContextFingerprint,
  }
}

export function isPolicyDecisionStale(decisionRecord, { proposal, riskFindings = [] }: PolicyContext = {}) {
  if (!decisionRecord || typeof decisionRecord !== 'object') return true
  const context = currentContext(proposal, riskFindings)
  return (
    decisionRecord.proposalFingerprint !== context.proposalFingerprint ||
    decisionRecord.securityContextFingerprint !== context.securityContextFingerprint ||
    decisionRecord.evaluatedPolicyVersion !== POLICY_VERSION
  )
}

export function isEligibleForFutureGateway(decisionRecord, context) {
  return (
    decisionRecord?.decision === POLICY_DECISIONS.ALLOW &&
    decisionRecord.eligibleForFutureGateway === true &&
    !isPolicyDecisionStale(decisionRecord, context)
  )
}

export function isTrustedPolicyDecisionRecord(decisionRecord) {
  return TRUSTED_POLICY_DECISIONS.has(decisionRecord)
}

function makeDecision({
  proposal,
  risk,
  decision,
  reasonCodes,
  appliedRules,
  now,
  stalePreviousDecision,
}) {
  const codes = unique(reasonCodes)
  const evaluatedAt = now || 'local-evaluation'
  const decisionMaterial = {
    policyVersion: POLICY_VERSION,
    proposalId: proposal.id,
    proposalRevision: proposal.revision,
    proposalFingerprint: proposal.proposalFingerprint,
    securityContextFingerprint: risk.securityContextFingerprint,
    decision,
    reasonCodes: codes,
  }

  const record = Object.freeze({
    decisionId: `decision_${shortFingerprint(decisionMaterial)}`,
    actionProposalId: proposal.id,
    proposalRevision: proposal.revision,
    decision,
    eligibleForFutureGateway: decision === POLICY_DECISIONS.ALLOW,
    reasonCodes: codes,
    evidenceReferences: evidenceReferences(proposal),
    riskFindingReferences: risk.references,
    evaluatedPolicyVersion: POLICY_VERSION,
    evaluatedAt,
    proposalFingerprint: proposal.proposalFingerprint,
    securityContextFingerprint: risk.securityContextFingerprint,
    confirmationState: confirmationSummary(proposal),
    actionState: proposal.state,
    appliedRules,
    stalePreviousDecision,
  })
  TRUSTED_POLICY_DECISIONS.add(record)
  return record
}

export function evaluateActionPolicy({
  proposal: proposalInput,
  riskFindings = [],
  previousDecision = null,
  now = 'local-evaluation',
}: PolicyContext = {}) {
  const { proposal, risk } = currentContext(proposalInput, riskFindings)
  const reasonCodes = []
  const appliedRules = []
  const stalePreviousDecision = previousDecision
    ? isPolicyDecisionStale(previousDecision, { proposal, riskFindings })
    : false
  if (stalePreviousDecision) reasonCodes.push(REASON_CODES.STALE_POLICY_DECISION)

  if (risk.malformed) reasonCodes.push(REASON_CODES.MALFORMED_RISK_INPUT)
  reasonCodes.push(...proposal.validationReasons)

  if (!proposal.actionType) reasonCodes.push(REASON_CODES.MISSING_ACTION_TYPE)
  else if (proposal.actionType !== ACTION_TYPES.TRANSFER_MONEY) reasonCodes.push(REASON_CODES.UNSUPPORTED_ACTION)

  if (!proposal.amount && !hasAny(reasonCodes, [REASON_CODES.MISSING_AMOUNT, REASON_CODES.INVALID_AMOUNT])) {
    reasonCodes.push(REASON_CODES.MISSING_AMOUNT)
  }
  if (!proposal.beneficiary && !reasonCodes.includes(REASON_CODES.MISSING_BENEFICIARY)) {
    reasonCodes.push(REASON_CODES.MISSING_BENEFICIARY)
  }
  if (proposal.beneficiary?.status === BENEFICIARY_STATUS.UNKNOWN_BENEFICIARY) {
    reasonCodes.push(REASON_CODES.UNKNOWN_BENEFICIARY, REASON_CODES.UNRESOLVED_CRITICAL_ENTITY)
  }

  if (risk.hasSafeAccountPattern) {
    reasonCodes.push(REASON_CODES.SAFE_ACCOUNT_PATTERN, REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)
    appliedRules.push('Safe-account transfer context denies transaction eligibility.')
  }
  if (risk.hasCredentialSolicitation) {
    reasonCodes.push(REASON_CODES.CREDENTIAL_SOLICITATION_CONTEXT, REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)
    appliedRules.push('Credential solicitation context denies transaction eligibility.')
  }
  if (risk.hasRemoteAccessContext) {
    reasonCodes.push(REASON_CODES.REMOTE_ACCESS_CONTEXT, REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)
    appliedRules.push('Remote-access or screen-sharing context denies transaction eligibility.')
  }
  if (risk.hasMaterialSocialEngineering) {
    reasonCodes.push(REASON_CODES.SOCIAL_ENGINEERING_CONTEXT)
    appliedRules.push('Material social-engineering context denies transaction eligibility.')
  }

  const missingEvidence = requiredEvidenceMissing(proposal)
  if (missingEvidence.length) {
    reasonCodes.push(REASON_CODES.MISSING_EVIDENCE)
    appliedRules.push(`Required evidence missing: ${missingEvidence.join(', ')}.`)
  }

  for (const field of Object.values(CONFIRMATION_FIELDS)) {
    const status = confirmationStatus(proposal, field)
    if (!status.valid) reasonCodes.push(...status.reasons)
  }

  const denyReasons = [
    REASON_CODES.MISSING_ACTION_TYPE,
    REASON_CODES.UNSUPPORTED_ACTION,
    REASON_CODES.INVALID_AMOUNT,
    REASON_CODES.UNSUPPORTED_CURRENCY,
    REASON_CODES.INVALID_ACTION_STATE,
    REASON_CODES.MALFORMED_RISK_INPUT,
    REASON_CODES.SAFE_ACCOUNT_PATTERN,
    REASON_CODES.CREDENTIAL_SOLICITATION_CONTEXT,
    REASON_CODES.SOCIAL_ENGINEERING_CONTEXT,
    REASON_CODES.REMOTE_ACCESS_CONTEXT,
  ]

  const finalReasons = unique(reasonCodes)
  const decision = hasAny(finalReasons, denyReasons)
    ? POLICY_DECISIONS.DENY
    : finalReasons.length
      ? POLICY_DECISIONS.CHALLENGE
      : POLICY_DECISIONS.ALLOW

  if (decision === POLICY_DECISIONS.ALLOW) {
    appliedRules.push('All transfer policy requirements are satisfied for the current proposal revision.')
  } else if (decision === POLICY_DECISIONS.CHALLENGE) {
    appliedRules.push('The transfer is not eligible until required fields, evidence, or confirmations are resolved.')
  } else {
    appliedRules.push('Deterministic policy prohibits this transfer from proceeding.')
  }

  return makeDecision({
    proposal,
    risk,
    decision,
    reasonCodes: finalReasons,
    appliedRules,
    now,
    stalePreviousDecision,
  })
}
