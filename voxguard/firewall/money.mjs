import { REASON_CODES, SUPPORTED_CURRENCIES } from './taxonomy.mjs'

function amountMinorFrom(input) {
  if (!input || typeof input !== 'object') return undefined
  if ('amountMinor' in input) return input.amountMinor
  if ('minor' in input) return input.minor
  return undefined
}

export function normalizeMoney(input) {
  const reasons = []
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { money: null, reasons: [REASON_CODES.MISSING_AMOUNT, REASON_CODES.MISSING_CURRENCY] }
  }

  const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : ''
  const amountMinor = amountMinorFrom(input)

  if (!currency) reasons.push(REASON_CODES.MISSING_CURRENCY)
  else if (!SUPPORTED_CURRENCIES.includes(currency)) reasons.push(REASON_CODES.UNSUPPORTED_CURRENCY)

  if (amountMinor == null) {
    reasons.push(REASON_CODES.MISSING_AMOUNT)
  } else if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) {
    reasons.push(REASON_CODES.INVALID_AMOUNT)
  }

  if (reasons.length) return { money: null, reasons }
  return { money: { currency, amountMinor }, reasons: [] }
}

export function formatMoney(money) {
  if (!money) return 'unresolved amount'
  const units = String(Math.floor(money.amountMinor / 100))
  const minor = String(money.amountMinor % 100).padStart(2, '0')
  return `${money.currency} ${units}.${minor}`
}
