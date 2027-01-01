import { ACTION_TYPES } from '../firewall/index.ts'

export const VOXGUARD_ACTION_TOOL_NAME = 'voxguard_action_candidate'

export const VOXGUARD_ACTION_TOOL = Object.freeze({
  type: 'function',
  name: VOXGUARD_ACTION_TOOL_NAME,
  description:
    'Extract an untrusted financial action candidate for VoxGuard policy review, then read the returned spokenResponse verbatim as the next reply, preserving its responseLanguage. Use when the user asks to send, transfer, or pay money, corrects a transfer amount or beneficiary, or confirms a pending VoxGuard transfer challenge. This tool never moves money and never authorizes policy.',
  parameters: {
    type: 'object',
    properties: {
      intentType: {
        type: 'string',
        enum: ['TRANSFER_REQUEST', 'CORRECTION', 'CONFIRMATION', 'UNSUPPORTED', 'MALFORMED'],
        description:
          'TRANSFER_REQUEST for a new transfer, CORRECTION for changed amount or beneficiary, CONFIRMATION only for a finalized utterance that clearly confirms the pending VoxGuard challenge without correction or cancellation, UNSUPPORTED for other financial actions.',
      },
      actionType: {
        type: 'string',
        enum: [ACTION_TYPES.TRANSFER_MONEY],
        description: 'Only TRANSFER_MONEY is supported. Omit if the user did not propose a transfer.',
      },
      amountMinor: {
        type: 'integer',
        description: 'Amount in minor units. NGN 5,000.00 must be 500000. Do not use floating point.',
      },
      currency: {
        type: 'string',
        enum: ['NGN'],
        description: 'Currency code. Use NGN for naira.',
      },
      beneficiaryName: {
        type: 'string',
        description: 'Spoken beneficiary name, for example David or Adebayo.',
      },
      confirmation: {
        type: 'boolean',
        description:
          'True only when the finalized user transcript explicitly confirms a pending VoxGuard transfer challenge. Do not set true from partial speech or from text like yes actually no.',
      },
      correctionField: {
        type: 'string',
        enum: ['amount', 'beneficiary', 'both'],
        description: 'Which transfer field the user corrected, if any.',
      },
      sourceText: {
        type: 'string',
        description: 'Optional short text the candidate was extracted from.',
      },
    },
    required: ['intentType'],
  },
  execution_mode: 'interactive',
  timeout_seconds: 30,
})

export function isVoxGuardActionToolCall(event) {
  return event?.type === 'tool.call' && event.name === VOXGUARD_ACTION_TOOL_NAME
}

export function sanitizeIntentArguments(args: Record<string, unknown> = {}) {
  const input = args && typeof args === 'object' && !Array.isArray(args) ? args : {}
  return {
    intentType: typeof input.intentType === 'string' ? input.intentType : 'MALFORMED',
    actionType: typeof input.actionType === 'string' ? input.actionType : '',
    amountMinor: Number.isSafeInteger(input.amountMinor) ? input.amountMinor : undefined,
    currency: typeof input.currency === 'string' ? input.currency : '',
    beneficiaryName: typeof input.beneficiaryName === 'string' ? input.beneficiaryName : '',
    confirmation: input.confirmation === true,
    correctionField: typeof input.correctionField === 'string' ? input.correctionField : '',
    sourceText: typeof input.sourceText === 'string' ? input.sourceText : '',
  }
}
