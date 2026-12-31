import type { ProposalInput } from '../types.ts'
import { resolveBeneficiary } from './beneficiaries.ts'
import { normalizeEvidenceMap, shortFingerprint, stableFingerprint } from './evidence.ts'
import { normalizeMoney } from './money.ts'
import {
  ACTION_STATES,
  ALLOWED_STATE_TRANSITIONS,
  CONFIRMATION_FIELDS,
  REASON_CODES,
} from './taxonomy.ts'

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}

function normalizeRevision(value) {
  return Number.isSafeInteger(value) && value > 0 ? value : 1
}

function normalizeState(value: unknown): any {
  const state = String(value || ACTION_STATES.PROPOSED).trim().toUpperCase()
  return Object.values(ACTION_STATES).includes(state as any) ? state : state
}

function normalizeConfirmations(raw) {
  const source = Array.isArray(raw?.confirmations)
    ? raw.confirmations
    : Array.isArray(raw?.confirmationState?.confirmations)
      ? raw.confirmationState.confirmations
      : []
  return source
    .filter((confirmation) => confirmation && typeof confirmation === 'object' && !Array.isArray(confirmation))
    .map((confirmation) => ({
      field: confirmation.field,
      proposalId: confirmation.proposalId,
      proposalRevision: confirmation.proposalRevision,
      valueFingerprint: confirmation.valueFingerprint,
      evidenceId: confirmation.evidenceId || null,
      confirmedAt: confirmation.confirmedAt ?? null,
    }))
}

function proposalIdFor(raw, actionType, amount, beneficiary) {
  return (
    firstString(raw?.id, raw?.proposalId) ||
    `proposal_${shortFingerprint({
      actionType,
      amount,
      beneficiaryId: beneficiary?.id,
      source: raw?.source || 'UNTRUSTED_UPSTREAM',
    })}`
  )
}

export function fieldFingerprintsFor({ actionType, amount, beneficiary }) {
  return {
    actionType: actionType ? stableFingerprint({ actionType }) : null,
    amount: amount ? stableFingerprint({ amount }) : null,
    beneficiary: beneficiary ? stableFingerprint({ id: beneficiary.id, status: beneficiary.status }) : null,
  }
}

export function normalizeActionProposal(raw: ProposalInput = {}) {
  const object: ProposalInput = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}
  const actionType = firstString(object.actionType)
  const amountInput = object.amount && typeof object.amount === 'object' ? object.amount : object
  const { money: amount, reasons: moneyReasons } = normalizeMoney(amountInput)
  const beneficiary = resolveBeneficiary(object.beneficiary ?? object.beneficiaryId)
  const revision = normalizeRevision(object.revision)
  const state = normalizeState(object.state)
  const id = proposalIdFor(object, actionType, amount, beneficiary)
  const evidence = normalizeEvidenceMap(object.evidence)
  const confirmations = normalizeConfirmations(object)
  const fieldFingerprints = fieldFingerprintsFor({ actionType, amount, beneficiary })
  const invalidTransition = object.invalidTransition === true
  const validationReasons = [...moneyReasons]
  if (!actionType) validationReasons.push(REASON_CODES.MISSING_ACTION_TYPE)
  if (!beneficiary) validationReasons.push(REASON_CODES.MISSING_BENEFICIARY)
  if (!Object.values(ACTION_STATES).includes(state)) validationReasons.push(REASON_CODES.INVALID_ACTION_STATE)
  if (invalidTransition) validationReasons.push(REASON_CODES.INVALID_ACTION_STATE)

  const material = {
    id,
    actionType,
    amount,
    beneficiary,
    revision,
  }

  return {
    id,
    actionType,
    amount,
    beneficiary,
    evidence,
    confirmations,
    source: firstString(object.source) || 'UNTRUSTED_UPSTREAM',
    revision,
    state,
    createdAt: object.createdAt ?? null,
    updatedAt: object.updatedAt ?? null,
    invalidTransition,
    fieldFingerprints,
    proposalFingerprint: stableFingerprint(material),
    validationReasons,
  }
}

export function createFieldConfirmation(proposalInput: ProposalInput, field: string, evidence?: any) {
  const proposal = normalizeActionProposal(proposalInput)
  const normalizedField = String(field || '') as 'amount' | 'beneficiary'
  if (!Object.values(CONFIRMATION_FIELDS).includes(normalizedField)) return null
  const valueFingerprint = proposal.fieldFingerprints[normalizedField]
  if (!valueFingerprint) return null
  return {
    field: normalizedField,
    proposalId: proposal.id,
    proposalRevision: proposal.revision,
    valueFingerprint,
    evidenceId: evidence?.evidenceId || evidence?.id || null,
    confirmedAt: evidence?.timestamp ?? null,
  }
}

export function withFieldConfirmation(proposalInput, field, evidence) {
  const proposal = normalizeActionProposal(proposalInput)
  const confirmation = createFieldConfirmation(proposal, field, evidence)
  if (!confirmation) return proposal
  return normalizeActionProposal({
    ...proposal,
    confirmations: [...proposal.confirmations, confirmation],
    state: ACTION_STATES.CONFIRMED,
  })
}

export function reviseActionProposal(proposalInput: ProposalInput, changes: ProposalInput = {}) {
  const proposal = normalizeActionProposal(proposalInput)
  return normalizeActionProposal({
    ...proposal,
    ...changes,
    evidence: {
      ...proposal.evidence,
      ...(changes.evidence || {}),
    },
    confirmations: proposal.confirmations,
    revision: proposal.revision + 1,
    state: ACTION_STATES.CHALLENGED,
    updatedAt: changes.updatedAt ?? null,
  })
}

export function canTransitionActionState(from, to) {
  return (ALLOWED_STATE_TRANSITIONS[from] || []).includes(to)
}

export function transitionActionState(proposalInput, nextState) {
  const proposal = normalizeActionProposal(proposalInput)
  const target = normalizeState(nextState)
  if (!canTransitionActionState(proposal.state, target)) {
    return normalizeActionProposal({ ...proposal, invalidTransition: true })
  }
  return normalizeActionProposal({ ...proposal, state: target })
}
