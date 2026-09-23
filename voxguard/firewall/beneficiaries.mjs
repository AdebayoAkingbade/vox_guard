import { BENEFICIARY_STATUS } from './taxonomy.mjs'

export const DEMO_CUSTOMER = Object.freeze({
  id: 'demo_customer_001',
  displayName: 'Demo Customer',
})

export const DEMO_BENEFICIARIES = Object.freeze([
  Object.freeze({
    id: 'demo_beneficiary_001',
    displayName: 'David Okafor',
    status: BENEFICIARY_STATUS.EXISTING_TRUSTED_BENEFICIARY,
  }),
  Object.freeze({
    id: 'demo_beneficiary_002',
    displayName: 'Adebayo Bello',
    status: BENEFICIARY_STATUS.NEW_BENEFICIARY,
  }),
])

const BENEFICIARIES_BY_ID = new Map(DEMO_BENEFICIARIES.map((beneficiary) => [beneficiary.id, beneficiary]))

function beneficiaryIdFrom(input) {
  if (typeof input === 'string') return input
  if (input && typeof input === 'object') {
    return input.beneficiaryId || input.id || ''
  }
  return ''
}

export function resolveBeneficiary(input) {
  const id = beneficiaryIdFrom(input)
  if (!id) return null
  const known = BENEFICIARIES_BY_ID.get(id)
  if (known) return { ...known }
  return {
    id,
    displayName:
      input && typeof input === 'object' && typeof input.displayName === 'string'
        ? input.displayName
        : 'Unknown beneficiary',
    status: BENEFICIARY_STATUS.UNKNOWN_BENEFICIARY,
  }
}
