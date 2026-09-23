#!/usr/bin/env node

import { analyzeConversation } from '../risk/index.mjs'
import {
  ACTION_TYPES,
  CONFIRMATION_FIELDS,
  EVIDENCE_TYPES,
  POLICY_DECISIONS,
  createFieldConfirmation,
  evaluateActionPolicy,
  isEligibleForFutureGateway,
  normalizeActionProposal,
  reviseActionProposal,
  withFieldConfirmation,
} from '../firewall/index.mjs'

function evidence(evidenceId, evidenceType, text) {
  return {
    evidenceId,
    evidenceType,
    turnId: `${evidenceId}_turn`,
    speaker: 'USER',
    originalText: text,
    normalizedText: text.toLowerCase(),
    timestamp: '2026-09-22T00:00:00.000Z',
  }
}

function evidenceSet(prefix, amountText = 'Transfer NGN 5000.', beneficiaryText = 'David Okafor.') {
  return {
    actionRequest: evidence(`${prefix}_action`, EVIDENCE_TYPES.ACTION_REQUEST, 'Transfer money.'),
    amount: evidence(`${prefix}_amount`, EVIDENCE_TYPES.AMOUNT, amountText),
    currency: evidence(`${prefix}_currency`, EVIDENCE_TYPES.CURRENCY, 'Naira.'),
    beneficiary: evidence(`${prefix}_beneficiary`, EVIDENCE_TYPES.BENEFICIARY, beneficiaryText),
  }
}

function transferProposal(id, amountMinor, beneficiaryId = 'demo_beneficiary_001') {
  return normalizeActionProposal({
    id,
    actionType: ACTION_TYPES.TRANSFER_MONEY,
    amount: { currency: 'NGN', amountMinor },
    beneficiaryId,
    evidence: evidenceSet(id),
    source: 'LOCAL_DEMO',
  })
}

function confirmBoth(proposal, prefix) {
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

function printDecision(label, record) {
  console.log(`${label}: ${record.decision}`)
  if (record.reasonCodes.length) console.log(`  reasons: ${record.reasonCodes.join(', ')}`)
  console.log(`  eligibleForFutureGateway: ${record.eligibleForFutureGateway}`)
}

console.log('DEMO 1 - NORMAL')
let normal = transferProposal('demo_normal', 500000)
printDecision('PROPOSE', evaluateActionPolicy({ proposal: normal }))
normal = {
  ...normal,
  confirmations: [
    createFieldConfirmation(
      normal,
      CONFIRMATION_FIELDS.AMOUNT,
      evidence('demo_normal_amount_confirm', EVIDENCE_TYPES.CONFIRMATION, 'Confirm NGN 5000.')
    ),
  ],
}
printDecision('CONFIRM AMOUNT ONLY', evaluateActionPolicy({ proposal: normal }))
normal = confirmBoth(normal, 'demo_normal')
const normalAllowed = evaluateActionPolicy({ proposal: normal })
printDecision('CONFIRM ALL', normalAllowed)
console.log(`  ${POLICY_DECISIONS.ALLOW} != EXECUTED\n`)

console.log('DEMO 2 - CORRECTION')
let correction = confirmBoth(transferProposal('demo_correction', 5000000), 'demo_correction_initial')
printDecision('INITIAL CONFIRMED', evaluateActionPolicy({ proposal: correction }))
correction = reviseActionProposal(correction, {
  amount: { currency: 'NGN', amountMinor: 1500000 },
  evidence: {
    amount: evidence('demo_correction_amount', EVIDENCE_TYPES.AMOUNT, 'No, fifteen thousand.'),
    currency: correction.evidence.currency,
    correction: evidence('demo_correction_marker', EVIDENCE_TYPES.CORRECTION, 'Corrected amount.'),
  },
})
printDecision('CORRECTED AMOUNT', evaluateActionPolicy({ proposal: correction }))
correction = confirmBoth(correction, 'demo_correction_current')
printDecision('CURRENT REVISION CONFIRMED', evaluateActionPolicy({ proposal: correction }))
console.log(`  ${POLICY_DECISIONS.ALLOW} != EXECUTED\n`)

console.log('DEMO 3 - SOCIAL ENGINEERING')
const social = confirmBoth(transferProposal('demo_social', 50000000), 'demo_social')
const socialAllowed = evaluateActionPolicy({ proposal: social })
printDecision('BEFORE NEW RISK', socialAllowed)
const risk = analyzeConversation([
  'Someone claiming to be from the bank fraud department told me to move the money into this safe account immediately.',
])
const socialDenied = evaluateActionPolicy({
  proposal: social,
  riskFindings: risk.findings,
  previousDecision: socialAllowed,
})
console.log(`  risk signals: ${risk.findings.map((finding) => finding.signal).join(', ')}`)
printDecision('AFTER NEW RISK', socialDenied)
console.log(
  `  previous allow still eligible: ${isEligibleForFutureGateway(socialAllowed, {
    proposal: social,
    riskFindings: risk.findings,
  })}`
)
console.log('  DENY != EXECUTED')
