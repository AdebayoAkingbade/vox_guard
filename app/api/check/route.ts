import { checkMessage, MAX_MESSAGE_CHARS } from '../../../lib/scam-check/check.ts'
import { createRateLimiter, json, readJson } from '../../../lib/http.ts'

// One shared bucket: enough for a single instance, not a substitute for a
// per-client limit at the edge.
const allow = createRateLimiter(60)

export async function POST(request: Request) {
  if (!request.headers.get('content-type')?.startsWith('application/json')) {
    return json({ error: 'Use application/json.' }, 415)
  }
  if (!allow()) return json({ error: 'Too many checks. Try again in a minute.' }, 429)
  let text: unknown
  try {
    text = (await readJson(request, 20_000))?.text
  } catch {
    return json({ error: 'Invalid or oversized request.' }, 400)
  }
  if (typeof text !== 'string' || !text.trim() || text.length > MAX_MESSAGE_CHARS) {
    return json({ error: `Enter a message of up to ${MAX_MESSAGE_CHARS} characters.` }, 400)
  }
  return json(checkMessage(text))
}
