// Process-wide state and the lazy agent bootstrap. Sessions live in memory, so
// run a single instance.
import { aai, loadEnv, publishAgent, readAgent, required, storedAgentId } from '../agents.ts'
import { VOXGUARD_ACTION_TOOL } from '../../voxguard/live/intent-tool.ts'
import { createLiveSessionStore } from '../../voxguard/live/session-store.ts'
import { createAmdIntentExtractor } from '../../voxguard/amd/intent-extractor.ts'
import { createAmdIntentService } from '../../voxguard/amd/intent-service.ts'
import { createRateLimiter } from '../http.ts'

export const isAmdDemoOnly = () => process.env.AMD_DEMO_ONLY === '1'
const configName = () => process.env.AGENT || 'minimal'
export const isLiveEnabled = () =>
  !isAmdDemoOnly() && (configName() === 'voxguard' || process.env.VOXGUARD_LIVE === '1')

function createState() {
  return {
    sessions: createLiveSessionStore(),
    amd: createAmdIntentService({ extractor: createAmdIntentExtractor({ env: process.env }) }),
    amdAllow: createRateLimiter(12),
    agent: null as Promise<{ id: string | null; name: string }> | null,
  }
}

// Survives Next.js hot reloads, which re-evaluate modules.
const store = globalThis as typeof globalThis & { __voxguard?: ReturnType<typeof createState> }
export const state = () => (store.__voxguard ??= createState())

async function bootstrapAgent() {
  loadEnv()
  if (!process.env.ASSEMBLYAI_API_KEY) required('ASSEMBLYAI_API_KEY', 'get one at https://www.assemblyai.com/dashboard/api-keys')
  const name = configName()
  const config = readAgent(name)
  const known = storedAgentId(name)
  if (known) {
    const agent = await aai(`/agents/${known}`)
    return { id: known, name: config.name || agent.name || 'Your agent' }
  }
  const { id } = await publishAgent(config, { name, reuseByName: true })
  return { id, name: config.name as string }
}

export function getAgent() {
  const current = state()
  if (isAmdDemoOnly()) return Promise.resolve({ id: null, name: 'VoxGuard' })
  current.agent ??= bootstrapAgent().catch((error) => {
    current.agent = null
    throw error
  })
  return current.agent
}

export async function getConsoleProps() {
  const live = isLiveEnabled()
  let agent: { id: string | null; name: string } = { id: null, name: 'VoxGuard' }
  let error = ''
  try {
    agent = await getAgent()
  } catch (cause) {
    console.error(cause instanceof Error ? cause.message : cause)
    error = 'Voice agent unavailable. Check the server log and your API key.'
  }
  return {
    agent: live ? { ...agent, name: 'Nues' } : agent,
    protectionLabel: live ? 'Protected by VoxGuard' : '',
    amdDemoOnly: isAmdDemoOnly(),
    actionTool: live ? VOXGUARD_ACTION_TOOL : null,
    error,
  }
}
