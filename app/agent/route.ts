import { aai } from '../../lib/agents.ts'
import { isTrustedRequest, json } from '../../lib/http.ts'
import { getAgent, isAmdDemoOnly } from '../../lib/voxguard/server.ts'

export const dynamic = 'force-dynamic'

// Header values and LLM keys are write-only at the API; hide them regardless.
function publicAgent(agent: any) {
  const copy = structuredClone(agent)
  for (const tool of copy.tools ?? []) {
    for (const header of tool.http?.headers ?? []) header.value = '<hidden>'
  }
  for (const llm of copy.llm ?? []) delete llm.api_key
  return copy
}

export async function GET(request: Request) {
  if (!isTrustedRequest(request)) return json({ error: 'local requests only' }, 403)
  if (isAmdDemoOnly()) return json({ error: 'Voice services are disabled in text demo mode.' }, 503)
  try {
    const { id } = await getAgent()
    return json(publicAgent(await aai(`/agents/${id}`)))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    return json({ error: 'could not load the agent' }, 502)
  }
}
