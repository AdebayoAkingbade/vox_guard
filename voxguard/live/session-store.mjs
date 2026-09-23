import { createVoxGuardLiveCoordinator } from './coordinator.mjs'

export function createLiveSessionStore({ now = () => new Date().toISOString() } = {}) {
  const sessions = new Map()

  function ensure(sessionId) {
    const key = sessionId || 'local-session'
    if (!sessions.has(key)) {
      sessions.set(key, createVoxGuardLiveCoordinator({ sessionId: key, now }))
    }
    return sessions.get(key)
  }

  return {
    start(sessionId) {
      const coordinator = ensure(sessionId)
      return coordinator.snapshot()
    },

    ingestTranscript(sessionId, event) {
      return ensure(sessionId).ingestTranscriptEvent(event)
    },

    ingestIntent(sessionId, toolCall) {
      return ensure(sessionId).ingestIntentToolCall(toolCall)
    },

    snapshot(sessionId) {
      return ensure(sessionId).snapshot()
    },

    end(sessionId) {
      if (sessionId) sessions.delete(sessionId)
    },

    reset(sessionId) {
      ensure(sessionId).reset()
      return ensure(sessionId).snapshot()
    },

    size() {
      return sessions.size
    },
  }
}
