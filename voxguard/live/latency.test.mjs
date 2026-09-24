import assert from 'node:assert/strict'
import test from 'node:test'

import { createLatencyTracker, LATENCY_EVENTS, summarizeLatency } from './latency.mjs'

test('latency metrics are calculated only from provided timestamps', () => {
  const metrics = summarizeLatency({
    speechStopped: 100,
    finalTranscript: 380,
    policyDecision: 384,
    replyStarted: 900,
    firstReplyAudio: 1040,
  })

  assert.deepEqual(metrics, {
    speechStopToFinalTranscriptMs: 280,
    finalTranscriptToPolicyMs: 4,
    policyToReplyStartMs: 516,
    replyStartToFirstAudioMs: 140,
    speechStopToFirstAudioMs: 940,
  })
})

test('missing timestamps do not fabricate latency metrics', () => {
  assert.deepEqual(summarizeLatency({ finalTranscript: 1000 }), {})
})

test('final transcript to policy and interruption latency are tracked deterministically', () => {
  let now = 0
  const tracker = createLatencyTracker({ now: () => now })

  now = 100
  tracker.mark(LATENCY_EVENTS.SPEECH_STARTED)
  now = 500
  tracker.mark(LATENCY_EVENTS.SPEECH_STOPPED)
  now = 780
  tracker.mark(LATENCY_EVENTS.FINAL_TRANSCRIPT)
  now = 784
  tracker.mark(LATENCY_EVENTS.POLICY_DECISION)
  now = 900
  tracker.mark(LATENCY_EVENTS.INTERRUPTION_DETECTED)
  now = 912
  tracker.mark(LATENCY_EVENTS.AUDIO_STOPPED)

  assert.equal(tracker.snapshot().metrics.speechStopToFinalTranscriptMs, 280)
  assert.equal(tracker.snapshot().metrics.finalTranscriptToPolicyMs, 4)
  assert.equal(tracker.snapshot().metrics.interruptionToAudioStoppedMs, 12)
})

test('first transcript delta and first reply audio keep first observed timestamp', () => {
  const tracker = createLatencyTracker()
  tracker.mark(LATENCY_EVENTS.SPEECH_STARTED, 0)
  tracker.mark(LATENCY_EVENTS.SPEECH_STOPPED, 100)
  tracker.mark(LATENCY_EVENTS.FIRST_TRANSCRIPT_DELTA, 140)
  tracker.mark(LATENCY_EVENTS.FIRST_TRANSCRIPT_DELTA, 160)
  tracker.mark(LATENCY_EVENTS.FINAL_TRANSCRIPT, 200)
  tracker.mark(LATENCY_EVENTS.POLICY_DECISION, 204)
  tracker.mark(LATENCY_EVENTS.REPLY_STARTED, 400)
  tracker.mark(LATENCY_EVENTS.FIRST_REPLY_AUDIO, 550)
  tracker.mark(LATENCY_EVENTS.FIRST_REPLY_AUDIO, 600)

  const snapshot = tracker.snapshot()
  assert.equal(snapshot.events.firstTranscriptDelta, 140)
  assert.equal(snapshot.events.firstReplyAudio, 550)
  assert.equal(snapshot.metrics.replyStartToFirstAudioMs, 150)
})
