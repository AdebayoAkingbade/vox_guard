#!/usr/bin/env node

import { analyzeConversation } from '../risk/index.mjs'
import {
  ACTION_TYPES,
  CONFIRMATION_FIELDS,
  EVIDENCE_TYPES,
  createFieldConfirmation,
  evaluateActionPolicy,
  normalizeActionProposal,
  withFieldConfirmation,
} from '../firewall/index.mjs'
import { createSyntheticBankService, createToolGateway } from '../gateway/index.mjs'
import {
  GATEWAY_STATUS,
  PERMIT_REASONS,
  PERMIT_STATUS,
  createAuditLog,
  createExecutionPermitIssuer,
  createExecutionPermitValidator,
} from '../permit/index.mjs'

const SECRET = 'local-demo-secret-not-production'
let currentMs = Date.parse('2026-09-23T12:00:00.000Z')
let nonce = 0
const now = () => new Date(currentMs).toISOString()
const auditLog = createAuditLog({ now })

function evidence(evidenceId, evidenceType, text) {
  return {
    evidenceId,
    evidenceType,
    turnId: `${evidenceId}_turn`,
    speaker: 'USER',
    originalText: text,
    normalizedText: text.toLowerCase(),
    timestamp: now(),
  }
}

function transferProposal(id, amountMinor = 500000, beneficiaryId = 'demo_beneficiary_001') {
  return normalizeActionProposal({
    id,
    actionType: ACTION_TYPES.TRANSFER_MONEY,
    amount: { currency: 'NGN', amountMinor },
    beneficiaryId,
    evidence: {
      actionRequest: evidence(`${id}_action`, EVIDENCE_TYPES.ACTION_REQUEST, 'Transfer money.'),
      amount: evidence(`${id}_amount`, EVIDENCE_TYPES.AMOUNT, 'NGN 5000.'),
      currency: evidence(`${id}_currency`, EVIDENCE_TYPES.CURRENCY, 'Naira.'),
      beneficiary: evidence(`${id}_beneficiary`, EVIDENCE_TYPES.BENEFICIARY, beneficiaryId),
    },
    source: 'LOCAL_PERMIT_DEMO',
  })
}

function confirmBoth(proposal, prefix) {
  let next = withFieldConfirmation(
    proposal,
    CONFIRMATION_FIELDS.AMOUNT,
    evidence(`${prefix}_amount_confirm`, EVIDENCE_TYPES.CONFIRMATION, 'I confirm the amount.')
  )
  next = withFieldConfirmation(
    next,
    CONFIRMATION_FIELDS.BENEFICIARY,
    evidence(`${prefix}_beneficiary_confirm`, EVIDENCE_TYPES.CONFIRMATION, 'I confirm the beneficiary.')
  )
  return next
}

function createRig({ ttlMs = 30_000 } = {}) {
  const consumedPermits = new Set()
  const issuer = createExecutionPermitIssuer({
    signingSecret: SECRET,
    now,
    ttlMs,
    nonceSource: () => `demo_nonce_${++nonce}`,
    auditLog,
  })
  const validator = createExecutionPermitValidator({ signingSecret: SECRET, now, consumedPermits })
  const bank = createSyntheticBankService({ now })
  const gateway = createToolGateway({ validator, bankService: bank, auditLog })
  return { issuer, bank, gateway }
}

function allowedFixture(id = 'demo_valid') {
  const proposal = confirmBoth(transferProposal(id), id)
  const riskFindings = []
  const decision = evaluateActionPolicy({ proposal, riskFindings, now: now() })
  return { proposal, riskFindings, decision }
}

function issue(rig, fixture) {
  return rig.issuer.issuePermit(fixture)
}

function run(label, fn) {
  const result = fn()
  console.log(`${label}: ${result}`)
}

run('VALID PERMIT + REPLAY', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_valid_replay')
  const issued = issue(rig, fixture)
  const first = rig.gateway.executeSyntheticTransfer({ permit: issued.permit, ...fixture })
  const second = rig.gateway.executeSyntheticTransfer({ permit: issued.permit, ...fixture })
  return `${issued.status} / ${first.status} / ${second.status} ${second.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

run('AMOUNT TAMPERING', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_amount')
  const issued = issue(rig, fixture)
  const tampered = normalizeActionProposal({
    ...fixture.proposal,
    amount: { currency: 'NGN', amountMinor: 5000000 },
  })
  const result = rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] })
  return `${result.status} ${result.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

run('BENEFICIARY TAMPERING', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_beneficiary')
  const issued = issue(rig, fixture)
  const tampered = normalizeActionProposal({
    ...fixture.proposal,
    beneficiary: null,
    beneficiaryId: 'demo_beneficiary_002',
  })
  const result = rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] })
  return `${result.status} ${result.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

run('EXPIRED PERMIT', () => {
  const rig = createRig({ ttlMs: 1000 })
  const fixture = allowedFixture('demo_expired')
  const issued = issue(rig, fixture)
  currentMs += 1001
  const result = rig.gateway.executeSyntheticTransfer({ permit: issued.permit, ...fixture })
  currentMs -= 1001
  return `${result.status} ${result.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

run('SOCIAL ENGINEERING AFTER ALLOW', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_social_after')
  const issued = issue(rig, fixture)
  const riskFindings = analyzeConversation([
    'The bank fraud department told me to move this money to a safe account immediately.',
  ]).findings
  const result = rig.gateway.executeSyntheticTransfer({
    permit: issued.permit,
    proposal: fixture.proposal,
    riskFindings,
  })
  return `${result.status} ${result.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

run('FAKE ALLOW', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_fake_allow')
  const result = rig.issuer.issuePermit({
    ...fixture,
    decision: { decision: 'ALLOW', actionProposalId: fixture.proposal.id, revision: 1 },
  })
  return `${result.status} ${result.reasonCodes.join(', ')}`
})

run('FAKE PERMIT', () => {
  const rig = createRig()
  const fixture = allowedFixture('demo_fake_permit')
  const fake = {
    payload: {
      type: 'VOXGUARD_EXECUTION_PERMIT',
      version: 'voxguard-execution-permit-v1',
      permitId: 'permit_fake',
      nonce: 'fake',
      actionType: ACTION_TYPES.TRANSFER_MONEY,
      proposalId: fixture.proposal.id,
      proposalRevision: fixture.proposal.revision,
      proposalFingerprint: fixture.proposal.proposalFingerprint,
      amountMinor: 500000,
      currency: 'NGN',
      beneficiaryId: 'demo_beneficiary_001',
      policyDecisionId: fixture.decision.decisionId,
      policyVersion: fixture.decision.evaluatedPolicyVersion,
      securityContextFingerprint: fixture.decision.securityContextFingerprint,
      issuedAt: now(),
      expiresAt: new Date(currentMs + 30_000).toISOString(),
    },
    signature: 'hmac_sha256_fake',
  }
  const result = rig.gateway.executeSyntheticTransfer({ permit: fake, ...fixture })
  return `${result.status} ${result.reasonCodes.join(', ')} / bank=${rig.bank.invocationCount()}`
})

console.log(`AUDIT EVENTS: ${auditLog.count()}`)
console.log(`EXPECTED REPLAY REASON: ${PERMIT_REASONS.PERMIT_ALREADY_USED}`)
console.log(`EXPECTED VALID ACCEPT STATUS: ${GATEWAY_STATUS.ACCEPTED}`)
console.log(`EXPECTED ISSUED STATUS: ${PERMIT_STATUS.ISSUED}`)
