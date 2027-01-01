import type { SessionRequest } from '../../voxguard/types.ts'
function safeLogger(logger) {
  return logger && typeof logger.log === 'function' ? logger : null
}

function logExecution(logger, execution) {
  const target = safeLogger(logger)
  if (!target) return
  const reasonText = execution?.reasonCodes?.length ? ` ${execution.reasonCodes.join(',')}` : ''
  target.log(`VoxGuard execute-demo: ${execution?.status || 'BLOCKED'}${reasonText}`)
}

export function handleVoxGuardPost({
  pathname,
  body = {},
  sessions,
  logger = console,
}: { pathname?: string; body?: SessionRequest; sessions?: any; logger?: { log(line: string): void } } = {}) {
  if (!sessions) throw new Error('VoxGuard sessions store is required.')

  if (pathname === '/voxguard/session/start') {
    return { status: 200, body: { snapshot: sessions.start(body.sessionId) } }
  }
  if (pathname === '/voxguard/session/voice-end') {
    return { status: 200, body: { ok: true, snapshot: sessions.endVoice(body.sessionId) } }
  }
  if (pathname === '/voxguard/session/cancel') {
    return { status: 200, body: { ok: true, snapshot: sessions.cancel(body.sessionId) } }
  }
  if (pathname === '/voxguard/session/end') {
    return { status: 200, body: { ok: true, snapshot: sessions.end(body.sessionId) } }
  }
  if (pathname === '/voxguard/session/execute-demo') {
    const result = sessions.executeDemo(body.sessionId)
    logExecution(logger, result.execution)
    return { status: 200, body: result }
  }
  if (pathname === '/voxguard/turn') {
    return { status: 200, body: { snapshot: sessions.ingestTranscript(body.sessionId, body.event) } }
  }
  if (pathname === '/voxguard/intent') {
    return { status: 200, body: sessions.ingestIntent(body.sessionId, body.toolCall) }
  }
  if (pathname === '/voxguard/conversation-event') {
    return { status: 200, body: { snapshot: sessions.ingestConversationEvent(body.sessionId, body.event) } }
  }

  return { status: 404, body: { error: 'not found' } }
}
