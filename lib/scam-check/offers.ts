// Scams that arrive as an offer rather than a request for a secret: advance
// fees, impossible returns, prizes. Kept apart from voxguard/risk so the
// transaction firewall's behaviour does not change.

export interface OfferSignal {
  signal: 'ADVANCE_FEE' | 'GUARANTEED_RETURNS' | 'PRIZE_BAIT'
}

const OFFER = /\b(scholarship|job|employment|visa|loan|grant|prize|award|winnings?|lottery|giveaway|parcel|package|inheritance|admission|recruitment)\b/
const FEE = /\b(pay|send|deposit|transfer)\b[^.!?]{0,60}\b(fee|charge|deposit|token)\b|\b(processing|registration|application|clearance|activation|delivery|release|form)\s+fee\b/
const NEGATED = /\b(no|without|never|don't|do not)\b[^.!?]{0,30}\b(fee|pay|charge)\b/
const RETURNS = /\b(guaranteed|assured|risk[\s-]?free)\b[^.!?]{0,40}\b(returns?|profits?|income)\b|\b(double|triple)\s+your\s+(money|investment|capital)\b|\binvest\b[^.!?]{0,60}\b(get|receive|earn)\b[^.!?]{0,60}\b(in|within)\s+\d+\s*(hours?|days?|weeks?)\b/
const PRIZE = /\b(you (have )?won|you('ve| have) been selected|claim your (prize|reward|winnings?))\b/

export function detectOfferSignals(message: string): OfferSignal[] {
  const text = message.normalize('NFKC').toLowerCase().replace(/[\u2018\u2019]/g, "'")
  const found: OfferSignal[] = []
  if (OFFER.test(text) && FEE.test(text) && !NEGATED.test(text)) found.push({ signal: 'ADVANCE_FEE' })
  if (RETURNS.test(text)) found.push({ signal: 'GUARANTEED_RETURNS' })
  if (PRIZE.test(text)) found.push({ signal: 'PRIZE_BAIT' })
  return found
}
