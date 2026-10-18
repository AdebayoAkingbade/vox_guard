// @ts-check
// Policy-only reviews are deliberately isolated from live sessions, permits,
// gateways and banks. This module does not import any execution component.
import { randomUUID } from 'node:crypto'
import { createVoxGuardLiveCoordinator } from '../live/coordinator.mjs'
import { AmdError, MAX_INPUT_CHARS } from './intent-extractor.mjs'
import { redactSecretText } from '../shield/index.mjs'

export const AMD_EXECUTION_NOTICE = 'AMD proposes untrusted intent. VoxGuard policy decides eligibility. This text demo never issues an execution permit or calls a bank; ALLOW is not execution authorization.'
/** @typedef {ReturnType<typeof createVoxGuardLiveCoordinator>} Coordinator */
/** @typedef {{coordinator: Coordinator, revision: number, pending: boolean, confirmable: boolean, touched: number}} Review */
/** @param {{extractor: ReturnType<import('./intent-extractor.mjs').createAmdIntentExtractor>, now?: () => number}} options */
export function createAmdIntentService({ extractor, now = Date.now }) {
  const reviews = /** @type {Map<string, Review>} */ (new Map())
  let inFlight = 0
  const noExecution = { permitIssued: false, executionInvoked: false, authenticated: false, realMoneyMoved: false }

  function cleanup() {
    for (const [id, review] of reviews) if (!review.pending && now() - review.touched > 15 * 60_000) reviews.delete(id)
  }
  /** @param {Review} review @param {string} text */
  function turn(review, text) {
    return review.coordinator.ingestTranscriptEvent({ type: 'transcript.user', item_id: randomUUID(), text })
  }
  /** @param {Review} review @param {Record<string, unknown>} args */
  function candidate(review, args) {
    return review.coordinator.ingestIntentToolCall({ call_id: randomUUID(), arguments: args }).snapshot
  }
  /** @param {Coordinator} coordinator */
  function security(coordinator) {
    const snapshot = coordinator.snapshot()
    return { decision: snapshot.decision?.decision || 'DENY', reasonCodes: snapshot.decision?.reasonCodes || [],
      riskSignals: snapshot.risk.signals,
      proposal: snapshot.proposal ? { ...snapshot.proposal, source: 'UNTRUSTED_AMD_MODEL' } : null,
      ...noExecution, explanation: AMD_EXECUTION_NOTICE }
  }
  return {
    status: () => extractor.status(),
    /** @param {{text?: unknown, synthetic?: unknown, reviewId?: unknown}} body */
    async extract(body) {
      if (!body || typeof body !== 'object' || Array.isArray(body) || body.synthetic !== true ||
          typeof body.text !== 'string' || !body.text.trim() || body.text.length > MAX_INPUT_CHARS ||
          Object.keys(body).some(k => !['text', 'synthetic', 'reviewId'].includes(k)) ||
          (body.reviewId !== undefined && (typeof body.reviewId !== 'string' || !/^[a-f0-9-]{36}$/.test(body.reviewId)))) {
        throw new AmdError('INVALID_INPUT', 'Provide synthetic=true and bounded synthetic text only.', 400)
      }
      cleanup()
      if (inFlight >= 4) throw new AmdError('AMD_BUSY', 'Inference capacity is busy. Nothing was authorized.', 429)
      const reviewId = typeof body.reviewId === 'string' ? body.reviewId : randomUUID()
      let review = reviews.get(reviewId)
      if (!review && body.reviewId) throw new AmdError('REVIEW_EXPIRED', 'Start a new text review.', 409)
      if (!review) {
        if (reviews.size >= 128) throw new AmdError('AMD_BUSY', 'Review capacity is full. Try again later.', 429)
        review = { coordinator: createVoxGuardLiveCoordinator({ sessionId: reviewId }), revision: 0, pending: false, confirmable: false, touched: now() }
        reviews.set(reviewId, review)
      }
      if (review.pending) throw new AmdError('REVIEW_BUSY', 'Wait for this review to finish.', 409)
      review.pending = true
      review.confirmable = false
      review.revision += 1
      review.touched = now()
      inFlight += 1
      try {
        // Redaction happens inside the server adapter; model text is never used
        // as risk evidence. The full redacted user turn feeds the sentinel.
        const safeText = redactSecretText(body.text).redacted
        turn(review, safeText)
        const result = await extractor.extract(safeText)
        const intent = result.intent
        const existing = review.coordinator.snapshot().proposal
        const supported = ['TRANSFER_REQUEST', 'CORRECTION'].includes(intent.intentType)
        const snapshot = candidate(review, supported ? {
          intentType: existing ? 'CORRECTION' : 'TRANSFER_REQUEST', actionType: 'TRANSFER_MONEY',
          correctionField: 'both', amountMinor: intent.amountMinor ?? undefined,
          currency: intent.currency || '', beneficiaryName: intent.beneficiaryAlias || '',
        } : { intentType: intent.intentType === 'UNSUPPORTED' ? 'UNSUPPORTED' : 'MALFORMED' })
        // Missing correction fields must never inherit previously approved facts.
        const complete = intent.amountMinor !== null && intent.currency !== null && intent.beneficiaryAlias !== null
        if (!complete || intent.uncertain || intent.riskSignals.length) {
          review.confirmable = false
        } else {
          review.confirmable = supported && snapshot.decision?.decision === 'CHALLENGE' &&
            snapshot.proposal?.beneficiaryResolution === 'RESOLVED' && intent.currency === 'NGN'
        }
        // No model result can be a confirmation. Every input creates or revises
        // a challenged proposal. No permit issuer exists in this service.
        return { reviewId, revision: review.revision, proposal: intent, inference: result.inference,
          untrusted: true, canConfirm: review.confirmable, security: security(review.coordinator) }
      } catch (error) {
        // Keep accumulated risk, but remove all prior eligibility after failure.
        candidate(review, { intentType: 'MALFORMED' })
        if (error instanceof AmdError) { error.reviewId = reviewId; error.revision = review.revision }
        throw error
      } finally {
        review.pending = false
        review.touched = now()
        inFlight -= 1
      }
    },
    /** A separate explicit human control, never called by the intent endpoint.
     * @param {{reviewId?: unknown, revision?: unknown, confirm?: unknown}} body */
    confirm(body) {
      cleanup()
      if (!body || Object.keys(body).some(k => !['reviewId', 'revision', 'confirm'].includes(k)) ||
          typeof body.reviewId !== 'string' || !Number.isSafeInteger(body.revision) || body.confirm !== true) {
        throw new AmdError('INVALID_CONFIRMATION', 'Explicit confirmation of the displayed review is required.', 400)
      }
      const review = reviews.get(body.reviewId)
      if (!review || review.pending || !review.confirmable || review.revision !== body.revision) {
        throw new AmdError('STALE_REVIEW', 'This review cannot be confirmed. Extract and review the current request first.', 409)
      }
      turn(review, 'Yes, confirm the displayed synthetic transfer amount and beneficiary.')
      candidate(review, { intentType: 'CONFIRMATION', confirmation: true })
      review.confirmable = false
      review.touched = now()
      return { reviewId: body.reviewId, revision: review.revision, security: security(review.coordinator) }
    },
  }
}
