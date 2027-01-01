import type { LatencyEvents } from '../types.ts'
export const LATENCY_EVENTS = Object.freeze({
  SPEECH_STARTED: 'speechStarted',
  SPEECH_STOPPED: 'speechStopped',
  FIRST_TRANSCRIPT_DELTA: 'firstTranscriptDelta',
  FINAL_TRANSCRIPT: 'finalTranscript',
  TOOL_CANDIDATE: 'toolCandidate',
  POLICY_DECISION: 'policyDecision',
  REPLY_STARTED: 'replyStarted',
  FIRST_REPLY_AUDIO: 'firstReplyAudio',
  REPLY_COMPLETED: 'replyCompleted',
  INTERRUPTION_DETECTED: 'interruptionDetected',
  AUDIO_STOPPED: 'audioStopped',
})

function numericTime(value) {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : null
}

function duration(from, to) {
  if (from == null || to == null || to < from) return null
  return Math.round(to - from)
}

function compact(object) {
  return Object.fromEntries(Object.entries(object).filter(([, value]) => value != null))
}

export function summarizeLatency(events: LatencyEvents = {}) {
  return compact({
    speechStopToFinalTranscriptMs: duration(events.speechStopped, events.finalTranscript),
    finalTranscriptToPolicyMs: duration(events.finalTranscript, events.policyDecision),
    policyToReplyStartMs: duration(events.policyDecision, events.replyStarted),
    replyStartToFirstAudioMs: duration(events.replyStarted, events.firstReplyAudio),
    speechStopToFirstAudioMs: duration(events.speechStopped, events.firstReplyAudio),
    interruptionToAudioStoppedMs: duration(events.interruptionDetected, events.audioStopped),
  })
}

export function createLatencyTracker({ now = () => Date.now() } = {}) {
  let current: LatencyEvents = {}
  let lastSummary = {}

  function mark(event, at = now()) {
    const value = numericTime(at)
    if (value == null) return lastSummary

    if (event === LATENCY_EVENTS.SPEECH_STARTED) {
      current = { speechStarted: value }
    } else if (event === LATENCY_EVENTS.FIRST_TRANSCRIPT_DELTA) {
      if (current.firstTranscriptDelta == null) current.firstTranscriptDelta = value
    } else if (event === LATENCY_EVENTS.FIRST_REPLY_AUDIO) {
      if (current.firstReplyAudio == null) current.firstReplyAudio = value
    } else if (event === LATENCY_EVENTS.INTERRUPTION_DETECTED) {
      current.interruptionDetected = value
    } else if (event === LATENCY_EVENTS.AUDIO_STOPPED) {
      current.audioStopped = value
    } else {
      current[event] = value
    }

    lastSummary = summarizeLatency(current)
    return lastSummary
  }

  return {
    mark,
    snapshot() {
      return {
        events: { ...current },
        metrics: { ...lastSummary },
      }
    },
    reset() {
      current = {}
      lastSummary = {}
    },
  }
}
