import {
  POLICY_DECISIONS,
  POLICY_VERSION,
  evaluateActionPolicy,
  isEligibleForFutureGateway,
  normalizeActionProposal,
} from '../firewall/index.ts'
import { adaptRiskFindings } from '../firewall/risk-adapter.ts'
import { randomSecret, verifyPermitSignature } from './crypto.ts'
import { PERMIT_REASONS, PERMIT_TYPES, PERMIT_VERSION } from './taxonomy.ts'

function nowMs(now) {
  const value = now()
  if (value instanceof Date) return value.getTime()
  const millis = Date.parse(value)
  return Number.isFinite(millis) ? millis : Number(value)
}

function invalid(reasonCodes, details = {}) {
  const reasons = Array.isArray(reasonCodes) ? reasonCodes : [reasonCodes]
  return Object.freeze({
    valid: false,
    reasonCodes: reasons,
    details,
    payload: null,
  })
}

function valid(payload) {
  return Object.freeze({
    valid: true,
    reasonCodes: [],
    payload,
  })
}

function hasPermitShape(permit) {
  return (
    permit &&
    typeof permit === 'object' &&
    !Array.isArray(permit) &&
    permit.payload &&
    typeof permit.payload === 'object' &&
    !Array.isArray(permit.payload) &&
    typeof permit.signature === 'string'
  )
}

function requiredPayloadFields(payload) {
  return [
    'type',
    'version',
    'permitId',
    'nonce',
    'actionType',
    'proposalId',
    'proposalRevision',
    'proposalFingerprint',
    'amountMinor',
    'currency',
    'beneficiaryId',
    'policyDecisionId',
    'policyVersion',
    'securityContextFingerprint',
    'issuedAt',
    'expiresAt',
  ].every((field) => Object.hasOwn(payload, field))
}

function mismatch(actual, expected, reason) {
  return actual === expected ? null : reason
}

export function createExecutionPermitValidator({
  signingSecret = randomSecret(),
  now = () => new Date().toISOString(),
  consumedPermits = new Set(),
  policyVersion = POLICY_VERSION,
} = {}) {
  function validate({ permit, proposal: proposalInput, riskFindings = [] }: { permit?: any; proposal?: any; riskFindings?: any[] } = {}) {
    if (!permit) return invalid(PERMIT_REASONS.MISSING_PERMIT)
    if (!hasPermitShape(permit) || !requiredPayloadFields(permit.payload)) {
      return invalid(PERMIT_REASONS.MALFORMED_PERMIT)
    }
    const payload = permit.payload

    if (!verifyPermitSignature(payload, permit.signature, signingSecret)) {
      return invalid(PERMIT_REASONS.PERMIT_MODIFIED, { permitId: payload.permitId })
    }
    if (payload.type !== PERMIT_TYPES.EXECUTION_PERMIT || payload.version !== PERMIT_VERSION) {
      return invalid(PERMIT_REASONS.MALFORMED_PERMIT, { permitId: payload.permitId })
    }
    if (consumedPermits.has(payload.permitId) || consumedPermits.has(payload.nonce)) {
      return invalid(PERMIT_REASONS.PERMIT_ALREADY_USED, { permitId: payload.permitId })
    }
    if (payload.policyVersion !== policyVersion) {
      return invalid(PERMIT_REASONS.POLICY_VERSION_MISMATCH, {
        permitId: payload.permitId,
        policyVersion: payload.policyVersion,
        currentPolicyVersion: policyVersion,
      })
    }
    if (nowMs(now) > Date.parse(payload.expiresAt)) {
      return invalid(PERMIT_REASONS.PERMIT_EXPIRED, { permitId: payload.permitId, expiresAt: payload.expiresAt })
    }

    const proposal = normalizeActionProposal(proposalInput)
    const risk = adaptRiskFindings(riskFindings)
    const recomputed = evaluateActionPolicy({ proposal, riskFindings, now: new Date(nowMs(now)).toISOString() })
    const reasons = [
      mismatch(proposal.actionType, payload.actionType, PERMIT_REASONS.ACTION_MISMATCH),
      mismatch(proposal.id, payload.proposalId, PERMIT_REASONS.PROPOSAL_ID_MISMATCH),
      mismatch(proposal.revision, payload.proposalRevision, PERMIT_REASONS.PROPOSAL_REVISION_MISMATCH),
      mismatch(proposal.proposalFingerprint, payload.proposalFingerprint, PERMIT_REASONS.PROPOSAL_FINGERPRINT_MISMATCH),
      mismatch(proposal.amount?.amountMinor, payload.amountMinor, PERMIT_REASONS.AMOUNT_MISMATCH),
      mismatch(proposal.amount?.currency, payload.currency, PERMIT_REASONS.CURRENCY_MISMATCH),
      mismatch(proposal.beneficiary?.id, payload.beneficiaryId, PERMIT_REASONS.BENEFICIARY_MISMATCH),
      mismatch(risk.securityContextFingerprint, payload.securityContextFingerprint, PERMIT_REASONS.SECURITY_CONTEXT_CHANGED),
      mismatch(recomputed.decisionId, payload.policyDecisionId, PERMIT_REASONS.INVALID_AUTHORIZATION_STATE),
    ].filter(Boolean)

    if (recomputed.decision !== POLICY_DECISIONS.ALLOW) {
      reasons.push(PERMIT_REASONS.INVALID_AUTHORIZATION_STATE)
    }
    if (!isEligibleForFutureGateway(recomputed, { proposal, riskFindings })) {
      reasons.push(PERMIT_REASONS.INVALID_AUTHORIZATION_STATE)
    }

    if (reasons.length) return invalid([...new Set(reasons)], { permitId: payload.permitId })
    return valid(payload)
  }

  function consume(payload) {
    consumedPermits.add(payload.permitId)
    consumedPermits.add(payload.nonce)
  }

  return Object.freeze({
    validate,
    consume,
    consumedCount() {
      return consumedPermits.size / 2
    },
  })
}
