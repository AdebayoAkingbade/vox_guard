import { assessConversation } from './assess.mjs'
import { detectRiskSignals } from './detectors.mjs'
import { assemblyAiUserTranscriptToTurn, toConversationTurns } from './normalize.mjs'

export { assessConversation } from './assess.mjs'
export { detectRiskSignals } from './detectors.mjs'
export { assemblyAiUserTranscriptToTurn, normalizeText, normalizeTurn, toConversationTurns } from './normalize.mjs'
export {
  CONFIDENCE,
  RECOMMENDED_POLICY,
  RISK_SIGNALS,
  SECRET_SOLICITATION_SIGNALS,
  SEVERITY,
} from './taxonomy.mjs'

export function analyzeConversation(input) {
  const turns = toConversationTurns(input)
  const findings = detectRiskSignals(turns)
  const assessment = assessConversation(findings)
  return { turns, findings, assessment }
}

export class ConversationSentinel {
  #turns = []

  ingest(input) {
    const nextTurns = toConversationTurns(input, { startSequence: this.#turns.length })
    this.#turns.push(...nextTurns)
    return this.analyze()
  }

  ingestAssemblyAiFinalTranscript(event) {
    const turn = assemblyAiUserTranscriptToTurn(event, { sequence: this.#turns.length })
    if (turn) this.#turns.push(turn)
    return this.analyze()
  }

  analyze() {
    const findings = detectRiskSignals(this.#turns)
    const assessment = assessConversation(findings)
    return { turns: [...this.#turns], findings, assessment }
  }

  reset() {
    this.#turns = []
  }
}
