import { normalizeActionProposal } from '../firewall/index.ts'
import { createAuditLog } from '../permit/audit.ts'
import {
  AUDIT_EVENTS,
  GATEWAY_STATUS,
} from '../permit/taxonomy.ts'
import { createGatewayBankClient } from './synthetic-bank.ts'

export function createToolGateway({ validator, bankService, auditLog = createAuditLog() }: { validator?: any; bankService?: any; auditLog?: any } = {}) {
  if (!validator?.validate || !validator?.consume) {
    throw new Error('Tool gateway requires an execution permit validator.')
  }
  const bank = createGatewayBankClient(bankService)

  function executeSyntheticTransfer({ permit, proposal: proposalInput, riskFindings = [] }: { permit?: any; proposal?: any; riskFindings?: any[] } = {}) {
    const proposal = normalizeActionProposal(proposalInput)
    const validation = validator.validate({ permit, proposal, riskFindings })
    if (!validation.valid) {
      auditLog.record(AUDIT_EVENTS.GATEWAY_REJECTED, {
        reasonCodes: validation.reasonCodes,
        permitId: permit?.payload?.permitId || null,
        proposalId: proposal.id,
      })
      return Object.freeze({
        status: GATEWAY_STATUS.REJECTED,
        reasonCodes: validation.reasonCodes,
        syntheticResult: null,
      })
    }

    const payload = validation.payload
    const syntheticResult = bank.executeSyntheticTransfer({
      permitId: payload.permitId,
      proposalId: proposal.id,
      actionType: proposal.actionType,
      amountMinor: proposal.amount.amountMinor,
      currency: proposal.amount.currency,
      beneficiaryId: proposal.beneficiary.id,
    })
    validator.consume(payload)

    auditLog.record(AUDIT_EVENTS.GATEWAY_ACCEPTED, {
      permitId: payload.permitId,
      proposalId: proposal.id,
      syntheticTransactionId: syntheticResult.syntheticTransactionId,
    })
    auditLog.record(AUDIT_EVENTS.SYNTHETIC_TRANSFER_EXECUTED, {
      permitId: payload.permitId,
      proposalId: proposal.id,
      syntheticTransactionId: syntheticResult.syntheticTransactionId,
    })

    return Object.freeze({
      status: GATEWAY_STATUS.ACCEPTED,
      reasonCodes: [],
      syntheticResult,
    })
  }

  return Object.freeze({
    executeSyntheticTransfer,
  })
}
