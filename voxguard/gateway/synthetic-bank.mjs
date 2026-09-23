import { shortFingerprint } from '../firewall/evidence.mjs'
import { SYNTHETIC_TRANSFER_STATUS } from '../permit/taxonomy.mjs'

const GATEWAY_BANK_ACCESS = Symbol('VOXGUARD_SYNTHETIC_BANK_GATEWAY_ACCESS')

export function createSyntheticBankService({ now = () => new Date().toISOString() } = {}) {
  const transactions = []

  function executeSyntheticTransfer(request) {
    const result = Object.freeze({
      status: SYNTHETIC_TRANSFER_STATUS.SYNTHETIC_EXECUTED,
      syntheticTransactionId: `synthetic_${shortFingerprint({
        permitId: request.permitId,
        proposalId: request.proposalId,
        amountMinor: request.amountMinor,
        currency: request.currency,
        beneficiaryId: request.beneficiaryId,
        index: transactions.length,
      })}`,
      permitId: request.permitId,
      proposalId: request.proposalId,
      amountMinor: request.amountMinor,
      currency: request.currency,
      beneficiaryId: request.beneficiaryId,
      executedAt: now(),
      note: 'Synthetic demo transfer only. No real money moved.',
    })
    transactions.push(result)
    return result
  }

  return Object.freeze({
    invocationCount() {
      return transactions.length
    },
    transactions() {
      return [...transactions]
    },
    [GATEWAY_BANK_ACCESS]: executeSyntheticTransfer,
  })
}

export function createGatewayBankClient(bankService) {
  const execute = bankService?.[GATEWAY_BANK_ACCESS]
  if (typeof execute !== 'function') {
    throw new Error('Synthetic bank service is not gateway-bindable.')
  }
  return Object.freeze({
    executeSyntheticTransfer: execute,
  })
}
