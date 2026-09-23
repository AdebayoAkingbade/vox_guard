import { createHash } from 'node:crypto'

import { EVIDENCE_TYPES } from './taxonomy.mjs'

function sortValue(value) {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value)
        .filter(([, item]) => item !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, sortValue(item)])
    )
  }
  return value
}

export function stableStringify(value) {
  return JSON.stringify(sortValue(value))
}

export function stableFingerprint(value) {
  return createHash('sha256').update(stableStringify(value)).digest('hex')
}

export function shortFingerprint(value) {
  return stableFingerprint(value).slice(0, 16)
}

export function evidenceReference(evidence) {
  if (!evidence || typeof evidence !== 'object') return null
  return evidence.evidenceId || null
}

export function normalizeEvidence(raw, fallbackType) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const evidenceType = raw.evidenceType || fallbackType
  if (!evidenceType) return null
  const base = {
    evidenceId: raw.evidenceId || raw.id || '',
    turnId: raw.turnId || raw.item_id || raw.itemId || null,
    speaker: raw.speaker || null,
    originalText: typeof raw.originalText === 'string' ? raw.originalText : '',
    normalizedText: typeof raw.normalizedText === 'string' ? raw.normalizedText : '',
    timestamp: raw.timestamp ?? null,
    evidenceType,
  }
  if (!base.evidenceId) base.evidenceId = `evidence_${shortFingerprint(base)}`
  return base
}

export function normalizeEvidenceMap(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const entries = [
    ['actionRequest', EVIDENCE_TYPES.ACTION_REQUEST],
    ['amount', EVIDENCE_TYPES.AMOUNT],
    ['currency', EVIDENCE_TYPES.CURRENCY],
    ['beneficiary', EVIDENCE_TYPES.BENEFICIARY],
    ['confirmation', EVIDENCE_TYPES.CONFIRMATION],
    ['correction', EVIDENCE_TYPES.CORRECTION],
  ]
  const out = {}
  for (const [key, type] of entries) {
    const evidence = normalizeEvidence(raw[key], type)
    if (evidence) out[key] = evidence
  }
  return out
}

export function riskFindingReference(finding, index) {
  const evidence = finding?.evidence
  return {
    riskFindingId:
      finding?.riskFindingId ||
      finding?.findingId ||
      `risk_${shortFingerprint({
        index,
        signal: finding?.signal,
        evidence,
        reason: finding?.reason,
      })}`,
    signal: finding?.signal,
    severity: finding?.severity,
    confidence: finding?.confidence,
    evidenceId: evidence?.evidenceId || null,
    turnId: evidence?.turnId || null,
    sequence: evidence?.sequence ?? null,
  }
}
