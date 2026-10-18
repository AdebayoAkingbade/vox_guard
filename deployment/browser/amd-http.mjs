// @ts-check
// Small dispatch layer, matching voxguard-http.mjs. No execution routes.
import { AmdError } from '../../voxguard/amd/intent-extractor.mjs'

/** @param {{pathname: string, method: string|undefined, body?: any, service: ReturnType<import('../../voxguard/amd/intent-service.mjs').createAmdIntentService>}} options */
export async function handleAmdRequest({ pathname, method, body, service }) {
  try {
    if (pathname === '/api/amd/status' && method === 'GET') {
      return { status: 200, body: service.status() }
    }
    if (pathname === '/api/amd/intent' && method === 'POST') {
      return { status: 200, body: await service.extract(body) }
    }
    if (pathname === '/api/amd/demo/confirm' && method === 'POST') {
      return { status: 200, body: service.confirm(body) }
    }
    return { status: 404, body: { error: { code: 'NOT_FOUND', message: 'No such AMD route.' } } }
  } catch (error) {
    // Never return upstream bodies, request content, headers or raw exceptions.
    const known = error instanceof AmdError
    return { status: known ? error.status : 502, body: {
      error: { code: known ? error.code : 'AMD_UNAVAILABLE', message: known ? error.message : 'AMD inference failed safely.' },
      ...(known && error.reviewId ? { reviewId: error.reviewId, revision: error.revision, canConfirm: false } : {}),
      security: { decision: 'DENY', permitIssued: false, executionInvoked: false, authenticated: false, realMoneyMoved: false },
    } }
  }
}
