import { handleVoxGuardPost } from '../../../lib/voxguard/voxguard-http.ts'
import { isTrustedRequest, json, readJson } from '../../../lib/http.ts'
import { isAmdDemoOnly, state } from '../../../lib/voxguard/server.ts'

export async function POST(request: Request) {
  if (!isTrustedRequest(request)) return json({ error: 'local requests only' }, 403)
  if (isAmdDemoOnly()) return json({ error: 'Voice services are disabled in text demo mode.' }, 503)
  try {
    const body = await readJson(request, 1_000_000)
    const { pathname } = new URL(request.url)
    const handled = handleVoxGuardPost({ pathname, body, sessions: state().sessions })
    return json(handled.body, handled.status)
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    return json({ error: 'local security request failed' }, (error as { statusCode?: number }).statusCode || 400)
  }
}
