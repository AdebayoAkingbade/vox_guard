import { analyzeConversation } from '../../voxguard/risk/index.ts'
import { redactSecretText } from '../../voxguard/shield/index.ts'
import { detectOfferSignals } from './offers.ts'

export const MAX_MESSAGE_CHARS = 4000

export type Verdict = 'STOP' | 'CAUTION' | 'NO_WARNING_SIGNS'

const EXPLANATIONS: Record<string, string> = {
  BANK_IMPERSONATION: 'Claims to speak for your bank.',
  OTP_SOLICITATION: 'Asks for a one-time password (OTP). Nobody genuine needs it from you.',
  PIN_SOLICITATION: 'Asks for your PIN.',
  PASSWORD_SOLICITATION: 'Asks for your password.',
  CVV_SOLICITATION: 'Asks for the security code on your card.',
  URGENCY_PRESSURE: 'Rushes you so you have no time to check.',
  ACCOUNT_SUSPENSION_THREAT: 'Threatens to block or suspend your account.',
  SAFE_ACCOUNT_TRANSFER: 'Asks you to move money to a "safe" account.',
  REMOTE_ACCESS_REQUEST: 'Asks to control your phone or computer.',
  SCREEN_SHARING_REQUEST: 'Asks you to share your screen.',
  SECRECY_PRESSURE: 'Tells you to keep it secret.',
  SUSPICIOUS_MONEY_MOVEMENT: 'Asks you to move money.',
  ADVANCE_FEE: 'Asks you to pay before you can receive a job, scholarship, loan or prize.',
  GUARANTEED_RETURNS: 'Promises guaranteed or very fast investment returns.',
  PRIZE_BAIT: 'Says you have won or been selected for something.',
}

export interface CheckResult {
  verdict: Verdict
  headline: string
  advice: string[]
  warnings: { signal: string; explanation: string }[]
  redactedText: string
}

export function checkMessage(message: string): CheckResult {
  const { assessment } = analyzeConversation({ speaker: 'user', text: message })
  const offers = detectOfferSignals(message).map((offer) => offer.signal as string)
  const signals = [...new Set([...(assessment.signals as string[]), ...offers])]
  const stop =
    assessment.riskLevel === 'CRITICAL' ||
    assessment.riskLevel === 'HIGH' ||
    offers.includes('ADVANCE_FEE') ||
    offers.includes('GUARANTEED_RETURNS')
  const verdict: Verdict = stop ? 'STOP' : signals.length ? 'CAUTION' : 'NO_WARNING_SIGNS'

  const headline = {
    STOP: 'Stop. Do not listen to this person.',
    CAUTION: 'Be careful. Check this before you do anything.',
    NO_WARNING_SIGNS: 'No known warning signs found. That does not prove it is safe.',
  }[verdict]
  const advice = {
    STOP: [
      'Do not send money, codes, PINs or passwords.',
      'End the call or chat. Do not argue with them.',
      'Contact the organisation using a number or website you find yourself.',
      'If you already paid or shared a code, call your bank now.',
    ],
    CAUTION: ['Do not pay or share anything until you have verified it independently.'],
    NO_WARNING_SIGNS: ['This check only knows certain patterns. Verify anyone who asks you for money.'],
  }[verdict]

  return {
    verdict,
    headline,
    advice,
    warnings: signals.map((signal) => ({ signal, explanation: EXPLANATIONS[signal] ?? signal })),
    redactedText: redactSecretText(message).text ?? '',
  }
}
