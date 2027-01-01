// Shared domain types. Inputs arrive from voice, a model or a browser, so their
// fields stay `unknown` until the normalizers have checked them.

export interface Evidence {
  evidenceId?: string
  id?: string
  evidenceType?: string
  turnId?: string
  speaker?: string
  originalText?: string
  normalizedText?: string
  timestamp?: string | number | null
}

export interface Money {
  amountMinor?: number
  currency?: string
  [key: string]: unknown
}

export interface Beneficiary {
  id?: string
  name?: string
  status?: string
  [key: string]: unknown
}

export type ProposalInput = Record<string, any>

export interface RiskFinding {
  signal?: string
  severity?: string
  [key: string]: any
}

export interface PolicyContext {
  proposal?: ProposalInput
  riskFindings?: RiskFinding[]
  previousDecision?: any
  now?: string
}

export interface LatencyEvents {
  speechStarted?: number
  speechStopped?: number
  finalTranscript?: number
  firstTranscriptDelta?: number
  toolCandidate?: number
  policyDecision?: number
  replyStarted?: number
  firstReplyAudio?: number
  replyCompleted?: number
  interruptionDetected?: number
  audioStopped?: number
}

export interface SessionRequest {
  sessionId?: string
  event?: any
  toolCall?: any
}

export interface AmdResponseDiagnostics {
  model: string | null
  modelMatchesRequested: boolean
  finishReason: string | null
  hasContent: boolean
  hasToolCalls: boolean
}
