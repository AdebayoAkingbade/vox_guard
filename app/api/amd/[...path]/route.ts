import { handleAmdRequest } from '../../../../lib/voxguard/amd-http.ts'
import { isTrustedRequest, json, readJson } from '../../../../lib/http.ts'
import { state } from '../../../../lib/voxguard/server.ts'

const blocked = { decision: 'DENY', permitIssued: false, executionInvoked: false, authenticated: false, realMoneyMoved: false }
const fail = (status: number, code: string, message: string) => json({ error: { code, message }, security: blocked }, status)

async function handle(request: Request) {
  if (!isTrustedRequest(request)) return fail(403, 'LOCAL_ONLY', 'AMD demo requests must originate locally.')
  const post = request.method === 'POST'
  if (post && !request.headers.get('content-type')?.startsWith('application/json')) {
    return fail(415, 'JSON_REQUIRED', 'Use application/json.')
  }
  if (post && !state().amdAllow()) return fail(429, 'RATE_LIMITED', 'Text demo limit reached. Try again in a minute.')
  try {
    const body = post ? await readJson(request, 20_000) : undefined
    const { pathname } = new URL(request.url)
    const handled = await handleAmdRequest({ pathname, method: request.method, body, service: state().amd })
    return json(handled.body, handled.status)
  } catch {
    return fail(400, 'INVALID_INPUT', 'Invalid or oversized AMD request.')
  }
}

export { handle as GET, handle as POST }
