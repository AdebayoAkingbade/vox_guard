const KNOWN_SPEAKERS = new Set(['USER', 'AGENT', 'SYSTEM', 'TOOL', 'UNKNOWN'])

function firstString(...values) {
  for (const value of values) {
    if (typeof value === 'string' && value.trim()) return value
  }
  return ''
}

export function normalizeSpeaker(value) {
  const speaker = String(value || 'UNKNOWN').trim().toUpperCase()
  if (speaker === 'ASSISTANT') return 'AGENT'
  if (speaker === 'CALLER') return 'USER'
  return KNOWN_SPEAKERS.has(speaker) ? speaker : 'UNKNOWN'
}

export function normalizeText(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2010-\u2015]/g, ' ')
    .replace(/[^a-z0-9'"$]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

export function normalizeTurn(raw, sequence) {
  const object = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : null
  const originalText =
    typeof raw === 'string'
      ? raw
      : firstString(object?.originalText, object?.text, object?.transcript, object?.content)
  const upstreamId = firstString(object?.turnId, object?.id, object?.item_id, object?.itemId)
  const internalSequence = Number.isInteger(sequence) && sequence >= 0 ? sequence : 0
  const turnId = upstreamId || `turn-${String(internalSequence + 1).padStart(6, '0')}`

  return {
    turnId,
    turnIdSource: upstreamId ? 'UPSTREAM' : 'INTERNAL',
    speaker: typeof raw === 'string' ? 'USER' : normalizeSpeaker(object?.speaker ?? object?.role),
    originalText: String(originalText ?? ''),
    normalizedText: normalizeText(originalText),
    sequence: internalSequence,
    timestamp: object?.timestamp ?? null,
  }
}

export function toConversationTurns(input, { startSequence = 0 } = {}) {
  if (input == null) return []
  const rawTurns = Array.isArray(input) ? input : [input]
  return rawTurns.map((raw, index) => normalizeTurn(raw, startSequence + index))
}

export function assemblyAiUserTranscriptToTurn(event, { sequence = 0 } = {}) {
  if (!event || event.type !== 'transcript.user') return null
  return normalizeTurn(
    {
      turnId: event.item_id,
      speaker: 'USER',
      text: event.text,
      timestamp: event.timestamp,
    },
    sequence
  )
}
