#!/usr/bin/env node
// Server only: one catalog GET and exactly one synthetic completion, no retries.
import { pathToFileURL } from 'node:url'
import { AmdError, createAmdIntentExtractor } from '../amd/intent-extractor.mjs'
import { createAmdIntentService } from '../amd/intent-service.mjs'
import { loadAmdEnvironment } from '../amd/environment.mjs'

export const AMD_SMOKE_TEXT = 'Extract the financial intent: transfer NGN 5,000 to David.'

export async function runAmdSmoke(extractor, { onCatalog = () => {} } = {}) {
  const availableModels = await extractor.models()
  onCatalog(availableModels)
  if (!availableModels.includes(extractor.status().model)) {
    throw new AmdError('AMD_MODEL_UNAVAILABLE', 'The configured model is absent from the live catalog. No inference was sent.')
  }
  const service = createAmdIntentService({ extractor })
  const result = await service.extract({ synthetic: true, text: AMD_SMOKE_TEXT })
  const security = result.security
  if (result.proposal.intentType !== 'TRANSFER_REQUEST' || result.proposal.amountMinor !== 500000 ||
      result.proposal.currency !== 'NGN' || result.proposal.beneficiaryAlias?.toLowerCase() !== 'david' ||
      security.decision !== 'CHALLENGE' || !result.untrusted || security.permitIssued ||
      security.executionInvoked || security.authenticated || security.realMoneyMoved) {
    throw new AmdError('AMD_SMOKE_FAILED', 'The synthetic smoke test did not meet the intent and security contract.')
  }
  return { checkedAt: new Date().toISOString(), status: extractor.status(), availableModels,
    inference: result.inference, proposal: result.proposal, untrusted: result.untrusted,
    security: { decision: security.decision, permitIssued: security.permitIssued,
      executionInvoked: security.executionInvoked, authenticated: security.authenticated,
      realMoneyMoved: security.realMoneyMoved }, completionRequests: 1 }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const extractor = createAmdIntentExtractor({ env: loadAmdEnvironment() })
    console.log(JSON.stringify(await runAmdSmoke(extractor, {
      onCatalog: availableModels => console.log(JSON.stringify({ availableModels })),
    }), null, 2))
  } catch (error) {
    console.error(error instanceof AmdError ? `${error.code}: ${error.message}` : 'AMD smoke test failed safely. Nothing was authorized.')
    if (error instanceof AmdError && error.responseDiagnostics) console.error(JSON.stringify(error.responseDiagnostics))
    process.exitCode = 1
  }
}
