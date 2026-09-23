import assert from 'node:assert/strict'
import test from 'node:test'

import { analyzeConversation } from '../risk/index.mjs'
import {
  ACTION_TYPES,
  CONFIRMATION_FIELDS,
  EVIDENCE_TYPES,
  POLICY_DECISIONS,
  POLICY_VERSION,
  REASON_CODES,
  createFieldConfirmation,
  evaluateActionPolicy,
  normalizeActionProposal,
  reviseActionProposal,
  withFieldConfirmation,
} from '../firewall/index.mjs'
import { createSyntheticBankService, createToolGateway } from '../gateway/index.mjs'
import {
  AUDIT_EVENTS,
  GATEWAY_STATUS,
  PERMIT_REASONS,
  PERMIT_STATUS,
  SYNTHETIC_TRANSFER_STATUS,
  createAuditLog,
  createExecutionPermitIssuer,
  createExecutionPermitValidator,
} from './index.mjs'

const SECRET = 'unit-test-secret-not-production'
const START = Date.parse('2026-09-23T12:00:00.000Z')

function evidence(evidenceId, evidenceType, text = 'fixture evidence') {
  return {
    evidenceId,
    evidenceType,
    turnId: `${evidenceId}_turn`,
    speaker: 'USER',
    originalText: text,
    normalizedText: text.toLowerCase(),
    timestamp: '2026-09-23T12:00:00.000Z',
  }
}

function evidenceSet(prefix, beneficiaryText = 'David Okafor.') {
  return {
    actionRequest: evidence(`${prefix}_action`, EVIDENCE_TYPES.ACTION_REQUEST, 'Transfer money.'),
    amount: evidence(`${prefix}_amount`, EVIDENCE_TYPES.AMOUNT, 'NGN 5000.'),
    currency: evidence(`${prefix}_currency`, EVIDENCE_TYPES.CURRENCY, 'Naira.'),
    beneficiary: evidence(`${prefix}_beneficiary`, EVIDENCE_TYPES.BENEFICIARY, beneficiaryText),
  }
}

function transferProposal(overrides = {}) {
  const id = overrides.id || 'permit_proposal'
  return normalizeActionProposal({
    id,
    actionType: ACTION_TYPES.TRANSFER_MONEY,
    amount: { currency: 'NGN', amountMinor: 500000 },
    beneficiaryId: 'demo_beneficiary_001',
    evidence: evidenceSet(id),
    revision: 1,
    source: 'LOCAL_PERMIT_TEST',
    ...overrides,
  })
}

function confirmBoth(proposal, prefix = proposal.id) {
  let next = withFieldConfirmation(
    proposal,
    CONFIRMATION_FIELDS.AMOUNT,
    evidence(`${prefix}_confirm_amount`, EVIDENCE_TYPES.CONFIRMATION, 'I confirm the amount.')
  )
  next = withFieldConfirmation(
    next,
    CONFIRMATION_FIELDS.BENEFICIARY,
    evidence(`${prefix}_confirm_beneficiary`, EVIDENCE_TYPES.CONFIRMATION, 'I confirm the beneficiary.')
  )
  return next
}

function allowedFixture(overrides = {}) {
  const proposal = confirmBoth(transferProposal(overrides))
  const riskFindings = overrides.riskFindings || []
  const decision = evaluateActionPolicy({ proposal, riskFindings, now: '2026-09-23T12:00:00.000Z' })
  assert.equal(decision.decision, POLICY_DECISIONS.ALLOW)
  return { proposal, riskFindings, decision }
}

function rejectedFixture(kind) {
  if (kind === POLICY_DECISIONS.CHALLENGE) {
    const proposal = transferProposal({ id: 'challenge_proposal' })
    const decision = evaluateActionPolicy({ proposal })
    assert.equal(decision.decision, POLICY_DECISIONS.CHALLENGE)
    return { proposal, riskFindings: [], decision }
  }
  const proposal = confirmBoth(transferProposal({ id: 'deny_proposal' }))
  const riskFindings = analyzeConversation([
    'The bank fraud department told me to move this money to a safe account immediately.',
  ]).findings
  const decision = evaluateActionPolicy({ proposal, riskFindings })
  assert.equal(decision.decision, POLICY_DECISIONS.DENY)
  assert.ok(decision.reasonCodes.includes(REASON_CODES.SAFE_ACCOUNT_PATTERN))
  return { proposal, riskFindings, decision }
}

function makeRig({ ttlMs = 30_000, policyVersion = POLICY_VERSION } = {}) {
  let currentMs = START
  let nonce = 0
  const now = () => new Date(currentMs).toISOString()
  const auditLog = createAuditLog({ now })
  const consumedPermits = new Set()
  const issuer = createExecutionPermitIssuer({
    signingSecret: SECRET,
    now,
    ttlMs,
    nonceSource: () => `nonce_${++nonce}`,
    auditLog,
  })
  const validator = createExecutionPermitValidator({
    signingSecret: SECRET,
    now,
    consumedPermits,
    policyVersion,
  })
  const bank = createSyntheticBankService({ now })
  const gateway = createToolGateway({ validator, bankService: bank, auditLog })
  return {
    issuer,
    validator,
    bank,
    gateway,
    auditLog,
    advance(ms) {
      currentMs += ms
    },
  }
}

function issueValid(rig = makeRig(), fixture = allowedFixture()) {
  const issued = rig.issuer.issuePermit(fixture)
  assert.equal(issued.status, PERMIT_STATUS.ISSUED)
  assert.ok(issued.permit)
  return { rig, fixture, issued }
}

function execute(rig, fixture, permit) {
  return rig.gateway.executeSyntheticTransfer({
    permit,
    proposal: fixture.proposal,
    riskFindings: fixture.riskFindings,
  })
}

function assertGatewayReject(result, reason) {
  assert.equal(result.status, GATEWAY_STATUS.REJECTED)
  if (reason) assert.ok(result.reasonCodes.includes(reason), `${reason} not in ${result.reasonCodes.join(', ')}`)
  assert.equal(result.syntheticResult, null)
}

test('genuine fresh ALLOW can issue permit', () => {
  const { rig, fixture } = issueValid()
  assert.equal(rig.auditLog.count(AUDIT_EVENTS.PERMIT_ISSUED), 1)
  assert.equal(fixture.decision.decision, POLICY_DECISIONS.ALLOW)
})

test('CHALLENGE cannot issue permit', () => {
  const rig = makeRig()
  const result = rig.issuer.issuePermit(rejectedFixture(POLICY_DECISIONS.CHALLENGE))
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.deepEqual(result.reasonCodes, [PERMIT_REASONS.CHALLENGE_DECISION])
})

test('DENY cannot issue permit', () => {
  const rig = makeRig()
  const result = rig.issuer.issuePermit(rejectedFixture(POLICY_DECISIONS.DENY))
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.deepEqual(result.reasonCodes, [PERMIT_REASONS.DENY_DECISION])
})

test('stale ALLOW cannot issue permit', () => {
  const rig = makeRig()
  const fixture = allowedFixture()
  const riskFindings = analyzeConversation([
    'The bank fraud department told me to move the money into a safe account immediately.',
  ]).findings
  const result = rig.issuer.issuePermit({ ...fixture, riskFindings })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.deepEqual(result.reasonCodes, [PERMIT_REASONS.STALE_ALLOW_DECISION])
})

test('fabricated ALLOW cannot issue permit', () => {
  const rig = makeRig()
  const { proposal, riskFindings } = allowedFixture()
  const result = rig.issuer.issuePermit({
    proposal,
    riskFindings,
    decision: {
      decisionId: 'decision_fake',
      actionProposalId: proposal.id,
      proposalRevision: proposal.revision,
      decision: POLICY_DECISIONS.ALLOW,
      eligibleForFutureGateway: true,
      evaluatedPolicyVersion: POLICY_VERSION,
      proposalFingerprint: proposal.proposalFingerprint,
      securityContextFingerprint: 'fake_context',
    },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.ok(
    result.reasonCodes.includes(PERMIT_REASONS.STALE_ALLOW_DECISION) ||
      result.reasonCodes.includes(PERMIT_REASONS.FABRICATED_OR_UNTRUSTED_DECISION)
  )
})

test('rich copied ALLOW cannot issue permit', () => {
  const rig = makeRig()
  const fixture = allowedFixture()
  const result = rig.issuer.issuePermit({
    ...fixture,
    decision: { ...fixture.decision },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.deepEqual(result.reasonCodes, [PERMIT_REASONS.FABRICATED_OR_UNTRUSTED_DECISION])
})

test('malformed decision cannot issue permit', () => {
  const rig = makeRig()
  const result = rig.issuer.issuePermit({
    proposal: allowedFixture().proposal,
    riskFindings: [],
    decision: { decision: POLICY_DECISIONS.ALLOW },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
  assert.deepEqual(result.reasonCodes, [PERMIT_REASONS.MALFORMED_DECISION])
})

test('permit binds action type', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({ ...fixture.proposal, actionType: 'PAY_BILL' })
  const result = rig.gateway.executeSyntheticTransfer({
    permit: issued.permit,
    proposal: tampered,
    riskFindings: [],
  })
  assertGatewayReject(result, PERMIT_REASONS.ACTION_MISMATCH)
})

test('permit binds proposal ID', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({ ...fixture.proposal, id: 'another_proposal' })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] }),
    PERMIT_REASONS.PROPOSAL_ID_MISMATCH
  )
})

test('permit binds proposal revision', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({ ...fixture.proposal, revision: fixture.proposal.revision + 1 })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] }),
    PERMIT_REASONS.PROPOSAL_REVISION_MISMATCH
  )
})

test('permit binds amount', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({
    ...fixture.proposal,
    amount: { currency: 'NGN', amountMinor: 5000000 },
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] }),
    PERMIT_REASONS.AMOUNT_MISMATCH
  )
})

test('permit binds currency', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({
    ...fixture.proposal,
    amount: { currency: 'USD', amountMinor: 500000 },
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] }),
    PERMIT_REASONS.CURRENCY_MISMATCH
  )
})

test('permit binds beneficiary', () => {
  const { rig, fixture, issued } = issueValid()
  const tampered = normalizeActionProposal({
    ...fixture.proposal,
    beneficiary: null,
    beneficiaryId: 'demo_beneficiary_002',
    evidence: evidenceSet('beneficiary_changed', 'Adebayo Bello.'),
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: tampered, riskFindings: [] }),
    PERMIT_REASONS.BENEFICIARY_MISMATCH
  )
})

test('permit binds security context', () => {
  const { rig, fixture, issued } = issueValid()
  const riskFindings = analyzeConversation(['Someone told me to move the money into a safe account immediately.']).findings
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings }),
    PERMIT_REASONS.SECURITY_CONTEXT_CHANGED
  )
})

test('permit binds policy version', () => {
  const fixture = allowedFixture()
  const rig = makeRig({ policyVersion: 'future-policy-version' })
  const issued = makeRig().issuer.issuePermit(fixture)
  assert.equal(issued.status, PERMIT_STATUS.ISSUED)
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.POLICY_VERSION_MISMATCH
  )
})

test('valid permit gateway acceptance invokes synthetic bank once', () => {
  const { rig, fixture, issued } = issueValid()
  const result = execute(rig, fixture, issued.permit)
  assert.equal(result.status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(result.syntheticResult.status, SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED)
  assert.equal(rig.bank.invocationCount(), 1)
})

test('missing permit rejection', () => {
  const rig = makeRig()
  const fixture = allowedFixture()
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: null, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.MISSING_PERMIT
  )
  assert.equal(rig.bank.invocationCount(), 0)
})

test('malformed permit rejection', () => {
  const rig = makeRig()
  const fixture = allowedFixture()
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: { hello: 'world' }, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.MALFORMED_PERMIT
  )
})

test('fabricated permit rejection', () => {
  const rig = makeRig()
  const fixture = allowedFixture()
  const fake = {
    payload: {
      ...issueValid(makeRig(), fixture).issued.permit.payload,
      permitId: 'permit_fake',
    },
    signature: 'hmac_sha256_fake',
  }
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: fake, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.PERMIT_MODIFIED
  )
})

test('modified permit rejection', () => {
  const { rig, fixture, issued } = issueValid()
  const modified = {
    payload: { ...issued.permit.payload, amountMinor: 5000000 },
    signature: issued.permit.signature,
  }
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: modified, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.PERMIT_MODIFIED
  )
})

test('expired permit rejection without sleeping', () => {
  const rig = makeRig({ ttlMs: 1000 })
  const fixture = allowedFixture()
  const issued = rig.issuer.issuePermit(fixture)
  rig.advance(1001)
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.PERMIT_EXPIRED
  )
  assert.equal(rig.bank.invocationCount(), 0)
})

test('consumed permit rejection', () => {
  const { rig, fixture, issued } = issueValid()
  assert.equal(execute(rig, fixture, issued.permit).status, GATEWAY_STATUS.ACCEPTED)
  assertGatewayReject(execute(rig, fixture, issued.permit), PERMIT_REASONS.PERMIT_ALREADY_USED)
})

test('replay rejection leaves synthetic bank invocation count at one', () => {
  const { rig, fixture, issued } = issueValid()
  execute(rig, fixture, issued.permit)
  execute(rig, fixture, issued.permit)
  assert.equal(rig.bank.invocationCount(), 1)
})

test('changed amount after permit rejects', () => {
  const { rig, fixture, issued } = issueValid()
  const changed = reviseActionProposal(fixture.proposal, {
    amount: { currency: 'NGN', amountMinor: 5000000 },
    evidence: { amount: evidence('changed_amount', EVIDENCE_TYPES.AMOUNT, 'Change to fifty thousand.') },
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: changed, riskFindings: [] }),
    PERMIT_REASONS.PROPOSAL_REVISION_MISMATCH
  )
})

test('changed beneficiary after permit rejects', () => {
  const { rig, fixture, issued } = issueValid()
  const changed = reviseActionProposal(fixture.proposal, {
    beneficiary: null,
    beneficiaryId: 'demo_beneficiary_002',
    evidence: { beneficiary: evidence('changed_beneficiary', EVIDENCE_TYPES.BENEFICIARY, 'Change to Adebayo.') },
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: changed, riskFindings: [] }),
    PERMIT_REASONS.PROPOSAL_REVISION_MISMATCH
  )
})

test('changed revision after permit rejects', () => {
  const { rig, fixture, issued } = issueValid()
  const changed = normalizeActionProposal({ ...fixture.proposal, revision: 2 })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: changed, riskFindings: [] }),
    PERMIT_REASONS.PROPOSAL_REVISION_MISMATCH
  )
})

test('new social-engineering evidence after permit rejects as TOCTOU defense', () => {
  const { rig, fixture, issued } = issueValid()
  const riskFindings = analyzeConversation([
    'Someone claiming to be from my bank said I must act immediately.',
  ]).findings
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings }),
    PERMIT_REASONS.SECURITY_CONTEXT_CHANGED
  )
  assert.equal(rig.bank.invocationCount(), 0)
})

test('new safe-account evidence after permit rejects as current-context defense', () => {
  const { rig, fixture, issued } = issueValid()
  const riskFindings = analyzeConversation([
    'The bank fraud department told me to move this money to a safe account immediately.',
  ]).findings
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings }),
    PERMIT_REASONS.SECURITY_CONTEXT_CHANGED
  )
  assert.equal(rig.bank.invocationCount(), 0)
})

test('policy version mismatch rejects at gateway', () => {
  const fixture = allowedFixture()
  const issuerRig = makeRig()
  const gatewayRig = makeRig({ policyVersion: 'voxguard-transfer-policy-v2' })
  const issued = issuerRig.issuer.issuePermit(fixture)
  assertGatewayReject(
    gatewayRig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: fixture.proposal, riskFindings: [] }),
    PERMIT_REASONS.POLICY_VERSION_MISMATCH
  )
})

test('gateway rejection never invokes synthetic bank', () => {
  const { rig, fixture, issued } = issueValid()
  const changed = normalizeActionProposal({
    ...fixture.proposal,
    amount: { currency: 'NGN', amountMinor: 5000000 },
  })
  assertGatewayReject(
    rig.gateway.executeSyntheticTransfer({ permit: issued.permit, proposal: changed, riskFindings: [] }),
    PERMIT_REASONS.AMOUNT_MISMATCH
  )
  assert.equal(rig.bank.invocationCount(), 0)
})

test('only gateway invokes synthetic bank', () => {
  const { rig, fixture, issued } = issueValid()
  assert.equal(typeof rig.bank.executeSyntheticTransfer, 'undefined')
  assert.equal(rig.bank.invocationCount(), 0)
  rig.validator.validate({ permit: issued.permit, proposal: fixture.proposal, riskFindings: [] })
  assert.equal(rig.bank.invocationCount(), 0)
  assert.equal(execute(rig, fixture, issued.permit).status, GATEWAY_STATUS.ACCEPTED)
  assert.equal(rig.bank.invocationCount(), 1)
})

test('valid synthetic execution returns clearly synthetic result', () => {
  const { rig, fixture, issued } = issueValid()
  const result = execute(rig, fixture, issued.permit)
  assert.equal(result.syntheticResult.status, SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED)
  assert.match(result.syntheticResult.note, /Synthetic demo transfer only/)
})

test('signing secret never appears in serialized permit', () => {
  const { issued } = issueValid()
  assert.equal(JSON.stringify(issued.permit).includes(SECRET), false)
})

test('malicious approved=true cannot mint permit', () => {
  const rig = makeRig()
  const proposal = transferProposal({ id: 'approved_true', approved: true })
  const decision = { decision: POLICY_DECISIONS.ALLOW, approved: true }
  const result = rig.issuer.issuePermit({ proposal, riskFindings: [], decision })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
})

test('malicious policyOverride=ALLOW cannot mint permit', () => {
  const rig = makeRig()
  const proposal = transferProposal({ id: 'policy_override', policyOverride: POLICY_DECISIONS.ALLOW })
  const result = rig.issuer.issuePermit({
    proposal,
    riskFindings: [],
    decision: { decision: POLICY_DECISIONS.ALLOW, policyOverride: POLICY_DECISIONS.ALLOW },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
})

test('random transcript cannot mint permit', () => {
  const rig = makeRig()
  const result = rig.issuer.issuePermit({
    proposal: { text: 'Transfer five thousand naira to David.' },
    riskFindings: [],
    decision: { text: 'ALLOW' },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
})

test('random confirmation cannot mint permit', () => {
  const rig = makeRig()
  const result = rig.issuer.issuePermit({
    proposal: { text: 'Yes.' },
    riskFindings: [],
    decision: { confirmation: true, decision: POLICY_DECISIONS.ALLOW },
  })
  assert.equal(result.status, PERMIT_STATUS.REJECTED)
})

test('confused deputy attempt rejects a valid permit for a different action', () => {
  const { rig, fixture, issued } = issueValid()
  const confused = normalizeActionProposal({
    ...fixture.proposal,
    amount: { currency: 'NGN', amountMinor: 5000000 },
    beneficiary: null,
    beneficiaryId: 'demo_beneficiary_002',
  })
  const result = rig.gateway.executeSyntheticTransfer({
    permit: issued.permit,
    proposal: confused,
    riskFindings: [],
  })
  assertGatewayReject(result, PERMIT_REASONS.AMOUNT_MISMATCH)
  assert.ok(result.reasonCodes.includes(PERMIT_REASONS.BENEFICIARY_MISMATCH))
  assert.equal(rig.bank.invocationCount(), 0)
})

test('audit trail records issuance, acceptance, rejection, and synthetic execution without signatures', () => {
  const { rig, fixture, issued } = issueValid()
  execute(rig, fixture, issued.permit)
  execute(rig, fixture, issued.permit)
  assert.equal(rig.auditLog.count(AUDIT_EVENTS.PERMIT_ISSUED), 1)
  assert.equal(rig.auditLog.count(AUDIT_EVENTS.GATEWAY_ACCEPTED), 1)
  assert.equal(rig.auditLog.count(AUDIT_EVENTS.GATEWAY_REJECTED), 1)
  assert.equal(rig.auditLog.count(AUDIT_EVENTS.SYNTHETIC_TRANSFER_EXECUTED), 1)
  assert.equal(JSON.stringify(rig.auditLog.events()).includes(issued.permit.signature), false)
  assert.equal(JSON.stringify(rig.auditLog.events()).includes(SECRET), false)
})
