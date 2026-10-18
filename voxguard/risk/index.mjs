import { assessConversation } from './assess.mjs'
import { detectRiskSignals } from './detectors.mjs'
import { assemblyAiUserTranscriptToTurn, toConversationTurns } from './normalize.mjs'
import { aggregateLanguageSecurity } from '../language/index.mjs'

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
  const language = aggregateLanguageSecurity(turns)
  return { turns, findings, assessment, language }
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
    const language = aggregateLanguageSecurity(this.#turns)
    return { turns: [...this.#turns], findings, assessment, language }
  }

  reset() {
    this.#turns = []
  }
}
