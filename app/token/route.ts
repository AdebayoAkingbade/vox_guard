import { aai, loadEnv } from '../../lib/agents.ts'
import { isTrustedRequest, json } from '../../lib/http.ts'
import { isAmdDemoOnly } from '../../lib/voxguard/server.ts'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  if (!isTrustedRequest(request)) return json({ error: 'local requests only' }, 403)
  if (isAmdDemoOnly()) return json({ error: 'Voice services are disabled in text demo mode.' }, 503)
  try {
    loadEnv()
    return json(await aai('/token?product=voice_agent&expires_in_seconds=60'))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    return json({ error: 'token request failed' }, 502)
  }
}
