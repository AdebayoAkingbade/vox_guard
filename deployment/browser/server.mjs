#!/usr/bin/env node
// Talk to your agent from a browser tab.
//
//   npm start
//
// The API key stays in this process; the page only gets 60-second tokens.

import http from 'node:http'
import { aai, loadEnv, publishAgent, readAgent, required, storedAgentId } from '../../lib.mjs'
import { VOXGUARD_ACTION_TOOL } from '../../voxguard/live/intent-tool.mjs'
import { createLiveSessionStore } from '../../voxguard/live/session-store.mjs'
import { browserClientStateSource } from './voxguard-client-state.mjs'
import { handleVoxGuardPost } from './voxguard-http.mjs'
import { createAmdIntentExtractor } from '../../voxguard/amd/intent-extractor.mjs'
import { createAmdIntentService } from '../../voxguard/amd/intent-service.mjs'
import { handleAmdRequest } from './amd-http.mjs'
import { amdClientSource } from './amd-client.mjs'

// Same application, without booting or publishing a voice agent. This mode
// takes credentials from the process environment; scripts/start-amd.mjs loads
// only the AMD settings from .env without initializing the voice integration.
const AMD_DEMO_ONLY = process.env.AMD_DEMO_ONLY === '1'
if (!AMD_DEMO_ONLY) {
  loadEnv()
  required('ASSEMBLYAI_API_KEY', 'get one at https://www.assemblyai.com/dashboard/api-keys')
}

const AGENT_CONFIG_NAME = process.env.AGENT || 'minimal'
const VOXGUARD_LIVE_ENABLED = !AMD_DEMO_ONLY && (AGENT_CONFIG_NAME === 'voxguard' || process.env.VOXGUARD_LIVE === '1')
const LOCAL_AGENT_CONFIG = AMD_DEMO_ONLY ? null : readAgent(AGENT_CONFIG_NAME)

// A published id means the agent is managed elsewhere, so use it as it is.
const AGENT = await (async () => {
  if (AMD_DEMO_ONLY) return { id: null, name: 'VoxGuard' }
  const name = AGENT_CONFIG_NAME
  const known = storedAgentId(name)
  if (known) {
    try {
      const agent = await aai(`/agents/${known}`)
      return {
        id: known,
        name: LOCAL_AGENT_CONFIG.name || agent.name || 'Your agent',
      }
    } catch (error) {
      console.error(`Could not load agent ${known}: ${error.message}`)
      process.exit(1)
    }
  }
  const agent = LOCAL_AGENT_CONFIG
  try {
    const { id, created } = await publishAgent(agent, { name, reuseByName: true })
    console.log(`${created ? 'Created' : 'Updated'} "${agent.name}" from agents/${name}.jsonc`)
    return { id, name: agent.name }
  } catch (error) {
    console.error(`Could not publish agents/${name}.jsonc: ${error.message}`)
    process.exit(1)
  }
})()

if (!AMD_DEMO_ONLY) console.log(`Agent: ${AGENT.id}`)
if (VOXGUARD_LIVE_ENABLED) console.log('VoxGuard live security pipeline: enabled')

const voxGuardSessions = createLiveSessionStore()
const DISPLAY_AGENT = VOXGUARD_LIVE_ENABLED ? { ...AGENT, name: 'Nues' } : AGENT
const PROTECTION_LABEL = VOXGUARD_LIVE_ENABLED ? 'Protected by VoxGuard' : ''
const amdService = createAmdIntentService({ extractor: createAmdIntentExtractor({ env: process.env }) })
let amdWindowStart = Date.now()
let amdRequestCount = 0
const amdBlocked = { decision: 'DENY', permitIssued: false, executionInvoked: false, authenticated: false, realMoneyMoved: false }

// --- client ----------------------------------------------------------------
// Stringified and served as /app.js.
function clientApp() {
const $ = (id) => document.getElementById(id)
// The rate the API speaks. Both worklets resample, since a browser may
// ignore the rate an AudioContext asks for.
const WIRE_RATE = 24_000
const AGENT = window.AGENT
const VOXGUARD_ACTION_TOOL = window.VOXGUARD_ACTION_TOOL
const VOXGUARD_ACTION_TOOL_NAME = VOXGUARD_ACTION_TOOL?.name
setupAmdDemo({ securityRow, redactClientSecretText })

// Scratch buffers are reused: allocating on the audio thread causes glitches.
const CAPTURE_WORKLET = `
  class CaptureProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this._ratio = sampleRate / ${WIRE_RATE};
      this._pos = 0;
      this._prev = 0;
      this._src = null;
      this._out = null;
    }
    _toPcm(samples, len) {
      const pcm = new Int16Array(len);
      for (let i = 0; i < len; i++) {
        const s = Math.max(-1, Math.min(1, samples[i]));
        pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
      }
      return pcm;
    }
    process(inputs) {
      const ch = inputs[0]?.[0];
      if (!ch) return true;
      if (this._ratio === 1) {
        const pcm = this._toPcm(ch, ch.length);
        this.port.postMessage(pcm.buffer, [pcm.buffer]);
        return true;
      }
      const n = ch.length;
      if (!this._src || this._src.length < n + 1) {
        this._src = new Float32Array(n + 1);
        this._out = new Float32Array(Math.ceil((n + 1) / this._ratio) + 2);
      }
      const src = this._src;
      const out = this._out;
      src[0] = this._prev;
      src.set(ch, 1);
      let outLen = 0;
      let pos = this._pos;
      while (pos < n) {
        const i = Math.floor(pos);
        const frac = pos - i;
        out[outLen++] = src[i] + (src[i + 1] - src[i]) * frac;
        pos += this._ratio;
      }
      this._pos = pos - n;
      this._prev = ch[n - 1];
      if (outLen) {
        const pcm = this._toPcm(out, outLen);
        this.port.postMessage(pcm.buffer, [pcm.buffer]);
      }
      return true;
    }
  }
  registerProcessor('capture', CaptureProcessor);
`

// A ring buffer rather than one AudioBufferSource per chunk, which drifts and
// clicks under jitter. Posting 'stop' empties it for barge-in.
const PLAYBACK_WORKLET = `
  class PlaybackProcessor extends AudioWorkletProcessor {
    constructor() {
      super();
      this._ring = new Float32Array(sampleRate * 30);
      this._writePos = 0;
      this._readPos = 0;
      this._available = 0;
      this._step = ${WIRE_RATE} / sampleRate;
      this._rsPos = 0;
      this._rsPrev = 0;
      // After a gap the speaker sits at zero, so interpolating from the
      // pre-gap _rsPrev would click. Reset it instead.
      this._drained = false;
      this.port.onmessage = (e) => {
        if (e.data === 'stop') {
          this._writePos = this._readPos = this._available = 0;
          this._rsPos = this._rsPrev = 0;
          return;
        }
        const int16 = new Int16Array(e.data);
        // int16[-1] would make _rsPrev NaN, silencing the ring for good.
        if (!int16.length) return;
        if (this._drained) {
          this._rsPrev = 0;
          this._rsPos = 0;
          this._drained = false;
        }
        if (this._step === 1) {
          for (let i = 0; i < int16.length; i++) this._push(int16[i] / 32768);
          return;
        }
        const n = int16.length;
        let pos = this._rsPos;
        while (pos < n) {
          const i = Math.floor(pos);
          const frac = pos - i;
          const a = i === 0 ? this._rsPrev : int16[i - 1] / 32768;
          const b = int16[i] / 32768;
          this._push(a + (b - a) * frac);
          pos += this._step;
        }
        this._rsPos = pos - n;
        this._rsPrev = int16[n - 1] / 32768;
      };
    }
    _push(v) {
      if (this._available < this._ring.length) {
        this._ring[this._writePos] = v;
        this._writePos = (this._writePos + 1) % this._ring.length;
        this._available++;
      }
    }
    process(inputs, outputs) {
      const output = outputs[0];
      const out = output[0];
      const cap = this._ring.length;
      for (let i = 0; i < out.length; i++) {
        if (this._available > 0) {
          out[i] = this._ring[this._readPos];
          this._readPos = (this._readPos + 1) % cap;
          this._available--;
        } else {
          out[i] = 0;
          this._drained = true;
        }
      }
      // Mono source, stereo sink.
      for (let ch = 1; ch < output.length; ch++) output[ch].set(out);
      return true;
    }
  }
  registerProcessor('playback', PlaybackProcessor);
`

const blobUrl = (code) =>
  URL.createObjectURL(new Blob([code], { type: 'application/javascript' }))

let ws, captureCtx, playbackCtx, playback, mic, callStart, timer
let voxguardSessionId = null
let voxguardVoiceActive = false
let lastReplyEvent = null
let pendingToolResults = []
let voxguardQueue = Promise.resolve()
let lastSecuritySnapshot = null
const toolResultTracker = createToolResultTracker()
const latencyTracker = createClientLatencyTracker()
const earlyProtectiveMonitor = createClientEarlyProtectiveMonitor()

// --- microphones ---
// Labels stay empty until mic permission is granted, so this runs again after
// getUserMedia.
async function listMics() {
  if (!navigator.mediaDevices?.enumerateDevices) return
  const devices = await navigator.mediaDevices.enumerateDevices()
  const inputs = devices
    .filter((device) => device.kind === 'audioinput')
    // Chrome's synthetic entries alias a real device and duplicate it.
    .filter((device) => device.deviceId !== 'default' && device.deviceId !== 'communications')
  const select = $('mic')
  const chosen = select.value
  select.replaceChildren()
  const auto = document.createElement('option')
  auto.value = ''
  auto.textContent = 'Default microphone'
  select.append(auto)
  inputs.forEach((device, i) => {
    const option = document.createElement('option')
    option.value = device.deviceId
    option.textContent = device.label || `Microphone ${i + 1}`
    select.append(option)
  })
  if (chosen && inputs.some((device) => device.deviceId === chosen)) select.value = chosen
}
listMics()
navigator.mediaDevices?.addEventListener?.('devicechange', listMics)

$('btn').onclick = () => (ws?.readyState <= 1 ? stop() : start())
$('log-toggle').onclick = () => {
  const hidden = document.body.classList.toggle('no-side')
  $('log-toggle').textContent = hidden ? 'Show' : 'Hide'
}

// --- side pane tabs ---
let agentLoaded = false

function showTab(name) {
  for (const tab of ['events', 'security', 'agent']) {
    $('tab-' + tab).classList.toggle('on', tab === name)
    $(tab + '-body').hidden = tab !== name
  }
  if (name === 'agent' && !agentLoaded) {
    agentLoaded = true
    fetch('/agent')
      .then((res) => res.json())
      .then((agent) => {
        $('agent-body').replaceChildren()
        const pre = document.createElement('pre')
        pre.textContent = JSON.stringify(agent, null, 2)
        $('agent-body').append(pre)
      })
      .catch(() => {
        agentLoaded = false
        $('agent-body').textContent = 'Could not load the agent.'
      })
  }
}
$('tab-events').onclick = () => showTab('events')
$('tab-security').onclick = () => showTab('security')
$('tab-agent').onclick = () => showTab('agent')

async function addWorklet(ctx, code, name) {
  const url = blobUrl(code)
  try {
    await ctx.audioWorklet.addModule(url)
  } finally {
    URL.revokeObjectURL(url)
  }
  return new AudioWorkletNode(ctx, name)
}

async function start() {
  $('btn').disabled = true
  $('mic').disabled = true
  setStatus('connecting')

  try {
    await prepareVoxGuardForNewVoiceSession()

    // The API key never reaches the page; this token expires in 60 seconds.
    const res = await fetch('/token')
    if (!res.ok) {
      setStatus('error', 'could not mint a token, check the API key')
      reset()
      return
    }
    const { token } = await res.json()

    // Two contexts, created in the click handler so Safari starts them.
    captureCtx = new AudioContext({ sampleRate: WIRE_RATE })
    playbackCtx = new AudioContext({ sampleRate: WIRE_RATE })
    await Promise.all([captureCtx.resume(), playbackCtx.resume()])

    playback = await addWorklet(playbackCtx, PLAYBACK_WORKLET, 'playback')
    playback.connect(playbackCtx.destination)

    const deviceId = $('mic').value
    mic = await navigator.mediaDevices.getUserMedia({
      audio: {
        // A preference, not `exact`: an unplugged device falls back.
        ...(deviceId ? { deviceId } : {}),
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: false,
      },
    })
    listMics()
    const capture = await addWorklet(captureCtx, CAPTURE_WORKLET, 'capture')
    captureCtx.createMediaStreamSource(mic).connect(capture)

    const url = new URL('wss://agents.assemblyai.com/v1/ws')
    url.searchParams.set('token', token)
    ws = new WebSocket(url)
    const socket = ws
    const startup = createAssemblyAISessionStartupState()
    let terminalStartupError = false

    // The API takes base64 inside JSON, not binary frames.
    capture.port.onmessage = ({ data }) => {
      if (!startup.canSendAudio(socket.readyState)) return
      const bytes = new Uint8Array(data)
      let binary = ''
      for (let i = 0; i < bytes.length; i += 0x8000) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000))
      }
      socket.send(JSON.stringify({ type: 'input.audio', audio: btoa(binary) }))
      logEvent('up', 'input.audio')
    }

    // Everything about the agent lives server-side; the session just names it.
    ws.onopen = () => {
      const frame = startup.buildInitialUpdate(AGENT)
      if (!frame) return
      socket.send(JSON.stringify(frame))
      logEvent('up', 'session.update', describeAssemblyAISessionUpdate(frame))
    }

    ws.onmessage = async ({ data }) => {
      const msg = JSON.parse(data)
      switch (msg.type) {
        case 'session.ready':
          if (!startup.markReady(msg.session_id)) break
          voxguardSessionId = msg.session_id
          voxguardVoiceActive = true
          lastReplyEvent = null
          pendingToolResults = []
          toolResultTracker.reset()
          latencyTracker.reset()
          earlyProtectiveMonitor.reset()
          lastSecuritySnapshot = null
          voxguardQueue = Promise.resolve()
          callStart = Date.now()
          timer = setInterval(tick, 1000)
          tick()
          setStatus('listening')
          $('btn').disabled = false
          $('btn').textContent = 'End call'
          $('btn').classList.add('live')
          logEvent('down', msg.type, msg.session_id)
          if (VOXGUARD_ACTION_TOOL) {
            socket.send(JSON.stringify(buildAssemblyAIToolSessionUpdate(VOXGUARD_ACTION_TOOL)))
            logEvent('up', 'session.update', 'VoxGuard tool')
          }
          startVoxGuardSession(msg.session_id)
          break

        case 'input.speech.started':
          // Barge-in: empty the ring buffer so the agent stops mid-word.
          playback?.port.postMessage('stop')
          noteLatency('speechStarted')
          if (lastReplyEvent === 'reply.started') {
            noteLatency('interruptionDetected')
            noteLatency('audioStopped')
          }
          lastReplyEvent = msg.type
          setStatus('listening')
          logEvent('down', msg.type)
          updateVoxGuardConversationEvent(msg)
          break

        case 'input.speech.stopped':
          noteLatency('speechStopped')
          logEvent('down', msg.type)
          break

        case 'reply.started':
          noteLatency('replyStarted')
          lastReplyEvent = msg.type
          setStatus('speaking')
          logEvent('down', msg.type)
          updateVoxGuardConversationEvent(msg)
          break

        case 'reply.audio': {
          noteLatency('firstReplyAudio')
          const raw = atob(msg.data)
          const bytes = new Uint8Array(raw.length)
          for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i)
          playback?.port.postMessage(bytes.buffer, [bytes.buffer])
          logEvent('down', msg.type)
          break
        }

        case 'reply.done':
          noteLatency('replyCompleted')
          lastReplyEvent = msg.type
          setStatus('listening')
          if (msg.status === 'interrupted') {
            playback?.port.postMessage('stop')
            pendingToolResults = []
          } else {
            flushPendingToolResults()
          }
          logEvent('down', msg.type, msg.status)
          updateVoxGuardConversationEvent(msg)
          break

        // text is the full transcript so far, so it replaces.
        case 'transcript.user.delta':
          noteLatency('firstTranscriptDelta')
          partial('you', redactClientSecretText(msg.text))
          logEvent('down', msg.type, msg.text)
          handleEarlyProtectivePartial(msg)
          break

        // delta is the next word only, so it appends.
        case 'transcript.agent.delta':
          logEvent('down', msg.type, msg.delta)
          if (msg.reply_id && msg.reply_id === printedReply) break
          if (msg.reply_id !== liveReply) {
            liveReply = msg.reply_id
            dropPartial('agent')
          }
          partial('agent', appendDelta(partialText.agent || '', msg.delta))
          break

        case 'transcript.user':
          noteLatency('finalTranscript')
          addLine('you', redactClientSecretText(msg.text))
          logEvent('down', msg.type, msg.text)
          updateVoxGuardTurn({ ...msg, text: redactClientSecretText(msg.text) })
          break

        case 'transcript.agent':
          printedReply = msg.reply_id ?? printedReply
          addLine('agent', msg.text)
          logEvent('down', msg.type, msg.text)
          break

        case 'tool.call': {
          noteLatency('toolCandidate')
          const args = msg.arguments ?? {}
          logEvent('down', msg.type, formatToolTelemetry(msg.name, args))
          if (msg.name === VOXGUARD_ACTION_TOOL_NAME) handleVoxGuardToolCall(msg)
          break
        }

        case 'session.ended':
          logEvent('down', msg.type)
          socket.close()
          break

        case 'session.error': {
          const handled = startup.handleSessionError(msg)
          setStatus('error', handled.detail)
          logEvent('down', msg.type, handled.detail)
          console.warn('AssemblyAI session error', {
            code: redactAssemblyAIErrorText(msg.code),
            message: redactAssemblyAIErrorText(msg.message),
          })
          if (handled.terminal) {
            terminalStartupError = true
            cleanupAudioResources()
            if (socket.readyState <= 1) socket.close()
            reset()
          }
          break
        }

        default:
          logEvent('down', msg.type)
      }
    }

    ws.onclose = () => {
      if (ws === socket) ws = null
      endVoxGuardVoiceTransport()
      if (!terminalStartupError) setStatus('idle')
      reset()
    }
    ws.onerror = () => {
      if (ws === socket) ws = null
      endVoxGuardVoiceTransport()
      setStatus('error', 'connection failed')
      reset()
    }
  } catch (error) {
    setStatus('error', error.message)
    reset()
  }
}

function stop() {
  // Close cleanly so the session record ends, falling back to the socket.
  if (ws?.readyState === 1) {
    ws.send(JSON.stringify({ type: 'session.end' }))
    logEvent('up', 'session.end')
    const socket = ws
    setTimeout(() => { if (socket.readyState === 1) socket.close() }, 3000)
  } else {
    ws?.close()
  }
  cleanupAudioResources()
  endVoxGuardVoiceTransport()
  lastReplyEvent = null
  pendingToolResults = []
  toolResultTracker.reset()
  earlyProtectiveMonitor.reset()
  voxguardQueue = Promise.resolve()
  reset()
  setStatus('idle')
}

function cleanupAudioResources() {
  try {
    playback?.port.postMessage('stop')
  } catch {}
  mic?.getTracks().forEach((track) => track.stop())
  const captureClose = captureCtx?.close?.()
  const playbackClose = playbackCtx?.close?.()
  captureClose?.catch?.(() => {})
  playbackClose?.catch?.(() => {})
  captureCtx = playbackCtx = playback = mic = null
}

function reset() {
  clearInterval(timer)
  clearPartials()
  open.forEach((run) => paint(run, true))
  open.clear()
  $('btn').disabled = false
  $('mic').disabled = false
  $('btn').textContent = 'Start call'
  $('btn').classList.remove('live')
}

function setStatus(state, detail) {
  $('status').className = 'status ' + state
  $('status-text').textContent = detail || state
}

// $4.50 an hour, the list price at assemblyai.com/pricing. Billing is per
// session minute, so the running figure is an estimate, not an invoice.
const COST_PER_SECOND = 4.5 / 3600

function tick() {
  const seconds = Math.floor((Date.now() - callStart) / 1000)
  $('elapsed').textContent =
    Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0')
  $('cost').textContent = '$' + (seconds * COST_PER_SECOND).toFixed(3)
}

// --- VoxGuard live security -----------------------------------------------
async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
  const text = await res.text()
  let payload = null
  try {
    payload = text ? JSON.parse(text) : {}
  } catch {
    payload = { error: text || 'request failed' }
  }
  if (!res.ok) {
    const error = new Error(safeVoxGuardErrorMessage({ message: payload?.error }, 'Local security request failed.'))
    error.status = res.status
    error.payload = payload
    throw error
  }
  return payload
}

function startVoxGuardSession(sessionId) {
  enqueueVoxGuard(() => postJson('/voxguard/session/start', { sessionId }))
    .then(({ snapshot }) => {
      voxguardSessionId = snapshot?.session?.id || snapshot?.sessionId || sessionId
      voxguardVoiceActive = snapshot?.voice?.active === true
      renderSecurity(snapshot)
    })
    .catch((error) => renderSecurityError(error))
}

function prepareVoxGuardForNewVoiceSession() {
  const sessionId = voxguardSessionId
  if (!sessionId) return Promise.resolve()
  voxguardSessionId = null
  voxguardVoiceActive = false
  return postJson('/voxguard/session/cancel', { sessionId })
    .then(({ snapshot }) => renderSecurity(snapshot))
    .catch((error) => {
      const inactive = deactivateVoxGuardSnapshot(lastSecuritySnapshot, [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION])
      if (inactive) renderSecurity(inactive)
      console.warn('VoxGuard previous session cancellation failed', { message: safeVoxGuardErrorMessage(error) })
    })
}

function endVoxGuardVoiceSession(sessionId) {
  return postJson('/voxguard/session/voice-end', { sessionId })
    .then(({ snapshot }) => renderSecurity(snapshot))
    .catch((error) => {
      console.warn('VoxGuard voice-end failed', { message: safeVoxGuardErrorMessage(error) })
    })
}

function endVoxGuardVoiceTransport() {
  const sessionId = voxguardSessionId
  if (!sessionId) {
    const inactive = deactivateVoxGuardSnapshot(lastSecuritySnapshot, [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION])
    if (inactive) renderSecurity(inactive)
    return
  }
  if (!voxguardVoiceActive) return
  voxguardVoiceActive = false
  endVoxGuardVoiceSession(sessionId)
}

function updateVoxGuardTurn(event) {
  if (!voxguardSessionId) return
  enqueueVoxGuard(() => postJson('/voxguard/turn', { sessionId: voxguardSessionId, event: redactClientPayload(event) }))
    .then(({ snapshot }) => renderSecurity(snapshot))
    .catch((error) => renderSecurityError(error))
}

function handleEarlyProtectivePartial(event) {
  const advisory = earlyProtectiveMonitor.observe({
    text: event?.text || '',
    itemId: event?.item_id || 'partial',
  })
  if (!advisory) return
  playback?.port.postMessage('stop')
  noteLatency('interruptionDetected')
  noteLatency('audioStopped')
  addLine('agent', advisory.warning)
  logEvent('down', 'early.protective', `${advisory.signal} ${advisory.redactedText || ''}`)
}

function updateVoxGuardConversationEvent(event) {
  if (!voxguardSessionId) return
  const safeEvent = {
    type: event?.type,
    status: event?.status,
    reply_id: event?.reply_id,
    timestamp: new Date().toISOString(),
  }
  enqueueVoxGuard(() => postJson('/voxguard/conversation-event', { sessionId: voxguardSessionId, event: safeEvent }))
    .then(({ snapshot }) => renderSecurity(snapshot))
    .catch((error) => {
      console.warn('VoxGuard conversation event failed', { message: safeVoxGuardErrorMessage(error) })
    })
}

function handleVoxGuardToolCall(toolCall) {
  if (!voxguardSessionId) {
    const inactive = deactivateVoxGuardSnapshot(lastSecuritySnapshot, [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION])
    if (inactive) renderSecurity(inactive)
    queuePendingToolResult({
      call_id: toolCall.call_id,
      result: {
        type: 'VOXGUARD_SECURITY_DECISION',
        status: 'DENIED',
        decision: 'DENY',
        eligibleForFutureGateway: false,
        spokenResponse: "I couldn't find the active local safety session. No money has been moved.",
        reasonCodes: [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION],
      },
    })
    flushPendingToolResults()
    return
  }
  enqueueVoxGuard(() => postJson('/voxguard/intent', { sessionId: voxguardSessionId, toolCall: redactClientPayload(toolCall) }))
    .then(({ snapshot, toolResult }) => {
      noteLatency('policyDecision')
      renderSecurity(snapshot)
      queuePendingToolResult({ call_id: toolCall.call_id, result: toolResult })
      flushPendingToolResults()
    })
    .catch((error) => {
      renderSecurityError(error)
      queuePendingToolResult({
        call_id: toolCall.call_id,
        result: {
          type: 'VOXGUARD_SECURITY_DECISION',
          status: 'DENIED',
          decision: 'DENY',
          eligibleForFutureGateway: false,
          spokenResponse: "I couldn't complete the local safety check. No money has been moved.",
          reasonCodes: ['LOCAL_PIPELINE_ERROR'],
        },
      })
      flushPendingToolResults()
    })
}

function executeVoxGuardDemo() {
  if (!voxguardSessionId) {
    const execution = makeVoxGuardBlockedExecution(
      [CLIENT_EXECUTION_REASONS.NO_BROWSER_SESSION],
      'Execution request failed.'
    )
    renderSecurity(deactivateVoxGuardSnapshot(lastSecuritySnapshot, execution.reasonCodes), execution)
    logEvent('up', 'voxguard.execute-demo', execution.status + ' ' + execution.reasonCodes.join(', '))
    console.warn('VoxGuard execute-demo blocked', { reasonCodes: execution.reasonCodes })
    return
  }
  enqueueVoxGuard(() => postJson('/voxguard/session/execute-demo', { sessionId: voxguardSessionId }))
    .then(({ snapshot, execution }) => {
      renderSecurity(snapshot, execution)
      const display = deriveVoxGuardExecutionDisplay(execution)
      const status = display?.status || 'BLOCKED'
      const reasons = display?.reasonCodes?.length ? ' ' + display.reasonCodes.join(', ') : ''
      logEvent('up', 'voxguard.execute-demo', status + reasons)
    })
    .catch((error) => {
      const execution = makeVoxGuardBlockedExecution(
        [CLIENT_EXECUTION_REASONS.REQUEST_FAILED],
        'Execution request failed.'
      )
      renderSecurity(lastSecuritySnapshot, execution)
      logEvent('up', 'voxguard.execute-demo', execution.status + ' ' + execution.reasonCodes.join(', '))
      console.warn('VoxGuard execute-demo failed', { message: safeVoxGuardErrorMessage(error) })
    })
}

function enqueueVoxGuard(work) {
  voxguardQueue = voxguardQueue.catch(() => {}).then(work)
  return voxguardQueue
}

function queuePendingToolResult(pending) {
  if (!toolResultTracker.canQueue(pending.call_id)) {
    logEvent('up', 'tool.result.duplicate', pending.call_id)
    return false
  }
  toolResultTracker.markQueued(pending.call_id)
  pendingToolResults.push(pending)
  return true
}

function noteLatency(name) {
  latencyTracker.mark(name)
  renderLatencyDebug()
}

function renderLatencyDebug() {
  const body = $('events-body')
  let panel = $('latency-debug')
  const { metrics } = latencyTracker.snapshot()
  if (!Object.keys(metrics).length) {
    panel?.remove()
    return
  }
  if (!panel) {
    panel = document.createElement('div')
    panel.id = 'latency-debug'
    panel.className = 'latency-panel'
    body.prepend(panel)
  }
  panel.replaceChildren()
  const title = document.createElement('div')
  title.className = 'latency-title'
  title.textContent = 'Last turn latency'
  panel.append(title)
  for (const [label, value] of Object.entries(metrics)) {
    const row = document.createElement('div')
    row.className = 'latency-row'
    const key = document.createElement('span')
    key.textContent = label
    const val = document.createElement('span')
    val.textContent = `${value}ms`
    row.append(key, val)
    panel.append(row)
  }
}

function flushPendingToolResults() {
  if (lastReplyEvent !== 'reply.done' || !pendingToolResults.length || ws?.readyState !== 1) return
  for (const pending of pendingToolResults) {
    ws.send(
      JSON.stringify({
        type: 'tool.result',
        call_id: pending.call_id,
        result: JSON.stringify(pending.result),
      })
    )
    toolResultTracker.markSent(pending.call_id)
    logEvent('up', 'tool.result', pending.call_id)
  }
  pendingToolResults = []
}

function securityRow(label, value, cls) {
  const row = document.createElement('div')
  row.className = 'security-row' + (cls ? ' ' + cls : '')
  const key = document.createElement('span')
  key.className = 'security-key'
  key.textContent = label
  const body = document.createElement('span')
  body.className = 'security-value'
  body.textContent = value || 'none'
  row.append(key, body)
  return row
}

const SECURITY_BLOCKING_REASONS = new Set([
  'SAFE_ACCOUNT_PATTERN',
  'CREDENTIAL_SOLICITATION_CONTEXT',
  'SOCIAL_ENGINEERING_CONTEXT',
  'REMOTE_ACCESS_CONTEXT',
  'MALFORMED_RISK_INPUT',
  'UNSUPPORTED_ACTION',
  'INVALID_AMOUNT',
  'UNSUPPORTED_CURRENCY',
])

const ADDITIONAL_REQUIREMENT_REASONS = new Set([
  'AMOUNT_REQUIRES_CONFIRMATION',
  'BENEFICIARY_REQUIRES_CONFIRMATION',
  'NEW_BENEFICIARY_REQUIRES_CONFIRMATION',
  'CORRECTED_AMOUNT_REQUIRES_RECONFIRMATION',
  'CORRECTED_BENEFICIARY_REQUIRES_RECONFIRMATION',
  'MISSING_AMOUNT',
  'MISSING_BENEFICIARY',
  'MISSING_EVIDENCE',
])

function reasonText(codes, fallback = 'none') {
  return codes?.length ? codes.join(', ') : fallback
}

function permitScopeText(permit) {
  if (!permit?.scope) return 'none'
  return `${permit.scope.amountText} -> ${permit.scope.beneficiaryName}`
}

function languageDisplayText(language) {
  return language?.displayName || language?.primaryLanguageName || 'English'
}

function responseLanguageText(language) {
  const preference = language?.responseLanguagePreference || 'AUTO'
  const response = language?.responseLanguage || 'ENGLISH'
  return `${preference} -> ${response}`
}

function renderSecurity(snapshot, execution) {
  const body = $('security-body')
  body.replaceChildren()
  if (snapshot) lastSecuritySnapshot = snapshot
  const viewSnapshot = snapshot || lastSecuritySnapshot
  const renderState = deriveVoxGuardSecurityRenderState(viewSnapshot, execution)
  if (!viewSnapshot && !renderState.execution) {
    body.append(Object.assign(document.createElement('div'), { className: 'empty', textContent: 'No security state yet.' }))
    return
  }

  snapshot = viewSnapshot || {}
  const decision = snapshot.decision?.decision || 'NO_DECISION'
  const proposal = snapshot.proposal
  const reasonCodes = snapshot.decision?.reasonCodes || []
  const reasons = reasonText(reasonCodes, snapshot.notice?.code || 'none')
  const blockers = reasonCodes.filter((code) => SECURITY_BLOCKING_REASONS.has(code))
  const requirements = reasonCodes.filter((code) => ADDITIONAL_REQUIREMENT_REASONS.has(code))
  const riskSignals = snapshot.risk?.signals?.join(', ') || 'none'
  const futureGateway = snapshot.decision?.eligibleForFutureGateway ? 'eligible only; not executed' : 'not eligible'
  const permit = snapshot.permit || { status: 'NONE', ready: false }
  const gateway = snapshot.gateway || { status: 'NOT_INVOKED', reasonCodes: [] }
  const synthetic = snapshot.synthetic || { status: 'NONE', note: 'No synthetic transaction has run.', realMoneyMoved: false }
  const session = snapshot.session || { active: false, reasonCodes: [] }
  const voice = snapshot.voice || { status: session.active === false ? 'CLOSED' : 'ACTIVE', active: session.active !== false }
  const conversation = snapshot.conversation || {}
  const language = snapshot.language || {}
  const lastReply =
    conversation.lastReplyStatus === 'INTERRUPTED'
      ? 'INTERRUPTED BY USER'
      : conversation.lastReplyStatus || 'NONE'
  const panel = document.createElement('div')
  panel.className = 'security-panel decision-' + decision.toLowerCase()
  panel.append(
    securityRow('Voice', voice.status || (voice.active ? 'ACTIVE' : 'ENDED')),
    securityRow('Session', session.active === false ? 'INACTIVE' : 'ACTIVE', session.active === false ? '' : 'strong'),
    securityRow('Status', snapshot.status, 'strong'),
    securityRow('Decision', decision),
    securityRow('Future gateway', futureGateway),
    securityRow('Action', proposal?.actionType || 'none'),
    securityRow('Amount', proposal?.amountText || 'unresolved amount'),
    securityRow('Beneficiary', proposal?.beneficiaryText || 'unresolved beneficiary'),
    securityRow('Revision', proposal ? String(proposal.revision) : 'none'),
    securityRow('STT language', language.sttLanguage || 'UNKNOWN'),
    securityRow('Language', languageDisplayText(language)),
    securityRow('Code-switching', language.codeSwitched ? 'YES' : 'NO'),
    securityRow('Response language', responseLanguageText(language)),
    securityRow('Risk signals', riskSignals),
    securityRow('Security blockers', reasonText(blockers)),
    securityRow('Requirements', reasonText(requirements)),
    securityRow('Reasons', reasons),
    securityRow('Permit', permit.status || 'NONE', permit.ready ? 'strong' : ''),
    securityRow('Permit scope', permitScopeText(permit)),
    securityRow('Permit expires', permit.expiresAt || 'none'),
    securityRow('Gateway', gateway.status || 'NOT_INVOKED'),
    securityRow('Gateway reasons', reasonText(gateway.reasonCodes)),
    securityRow('Synthetic', synthetic.status || 'NONE'),
    securityRow('Real money moved', synthetic.realMoneyMoved ? 'YES' : 'NO'),
    securityRow('Last reply', lastReply),
    securityRow('Interruptions', String(conversation.interruptionCount || 0)),
    securityRow('Spoken', snapshot.spokenResponse || 'none')
  )
  if (renderState.execution) {
    panel.append(
      securityRow('Execution', renderState.execution.status, renderState.execution.succeeded ? 'strong' : ''),
      securityRow('Execution reason', reasonText(renderState.execution.reasonCodes)),
      securityRow('Execution message', renderState.execution.message)
    )
  }
  const action = document.createElement('div')
  action.className = 'security-action'
  const button = document.createElement('button')
  button.id = 'execute-demo'
  button.textContent = 'Execute Demo'
  button.disabled = renderState.executeDisabled
  button.onclick = executeVoxGuardDemo
  action.append(button)
  panel.append(action)
  body.append(panel)
}

function renderSecurityError(error) {
  const body = $('security-body')
  body.replaceChildren()
  const el = document.createElement('div')
  el.className = 'empty error-text'
  el.textContent = safeVoxGuardErrorMessage(error, 'Local security check failed.')
  body.append(el)
}

// --- transcript ---
const partialText = {}
const partialEl = {}
// The full reply arrives once its audio has been sent, which beats the audio
// playing out, so deltas keep coming after the line is printed. printedReply
// stops them rebuilding the same sentence underneath it.
let liveReply = null
let printedReply = null

// Deltas arrive with a leading space sometimes and without it other times, so
// add one only when neither side has one and the delta is not punctuation.
const ATTACHES_LEFT = /^[.,!?;:%°)\]}…'"’”]/
const NO_SPACE_AFTER = /[([{$\-\/'"‘“]$/

function appendDelta(text, delta) {
  if (!delta) return text
  if (!text) return delta
  if (/^\s/.test(delta) || /\s$/.test(text)) return text + delta
  if (ATTACHES_LEFT.test(delta) || NO_SPACE_AFTER.test(text)) return text + delta
  return text + ' ' + delta
}

function dropPartial(who) {
  partialEl[who]?.remove()
  delete partialEl[who]
  delete partialText[who]
}

function transcriptLine(who, text, cls) {
  if (!shouldRenderTranscriptLine(who)) return null
  const line = document.createElement('div')
  line.className = 'line ' + who + (cls ? ' ' + cls : '')
  const label = document.createElement('span')
  label.className = 'who'
  label.textContent = who === 'agent' ? AGENT.name : who
  const body = document.createElement('span')
  body.className = 'said'
  body.textContent = text
  line.append(label, body)
  return line
}

function clearEmpty(el) {
  const empty = el.querySelector('.empty')
  if (empty) empty.remove()
}

function scroll(el) {
  el.scrollTop = el.scrollHeight
}

function partial(who, text) {
  if (!shouldRenderTranscriptLine(who)) return
  clearEmpty($('transcript'))
  partialText[who] = text
  if (partialEl[who]) {
    partialEl[who].querySelector('.said').textContent = text
  } else {
    partialEl[who] = transcriptLine(who, text, 'partial')
    if (partialEl[who]) $('transcript').append(partialEl[who])
  }
  scroll($('transcript'))
}

function addLine(who, text) {
  if (!shouldRenderTranscriptLine(who)) return
  clearEmpty($('transcript'))
  dropPartial(who)
  const line = transcriptLine(who, redactClientSecretText(text))
  if (line) $('transcript').append(line)
  scroll($('transcript'))
}

function clearPartials() {
  for (const who of Object.keys(partialEl)) dropPartial(who)
  liveReply = printedReply = null
}

// --- event log ---
// Audio frames arrive ~190 times a second each way, so these types hold a row
// open and count into it. Both streams run at once, hence a row per key.
const COALESCE = new Set([
  'input.audio',
  'reply.audio',
  'transcript.user.delta',
  'transcript.agent.delta',
])
const open = new Map()

function eventRow(direction, type, detail) {
  const row = document.createElement('div')
  row.className = 'event ' + direction
  const at = document.createElement('span')
  at.className = 'at'
  at.textContent = (callStart ? (Date.now() - callStart) / 1000 : 0).toFixed(1) + 's'
  const arrow = document.createElement('span')
  arrow.className = 'dir'
  arrow.textContent = direction === 'up' ? '↑' : '↓'
  const name = document.createElement('span')
  name.className = 'type'
  name.textContent = type
  const count = document.createElement('span')
  count.className = 'count'
  const info = document.createElement('span')
  info.className = 'detail'
  if (detail) info.textContent = detail
  row.append(at, arrow, name, count, info)
  return row
}

// Ten repaints a second, plus one when the run closes.
function paint(live, final) {
  const now = performance.now()
  if (!final && now - live.painted < 100) return
  live.painted = now
  live.row.querySelector('.count').textContent = live.count > 1 ? '×' + live.count : ''
  if (live.detail) live.row.querySelector('.detail').textContent = live.detail
}

function logEvent(direction, type, detail) {
  const log = $('events-body')
  clearEmpty(log)
  const key = direction + ' ' + type
  const safeDetail = safeDebugDetail(detail)
  const live = open.get(key)
  if (live) {
    live.count += 1
    if (safeDetail) live.detail = safeDetail
    paint(live)
    return
  }
  // A real event closes the open runs, so the next burst starts a new row.
  if (!COALESCE.has(type)) {
    open.forEach((run) => paint(run, true))
    open.clear()
  }
  // Only follow the tail if the reader is there.
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40
  const row = eventRow(direction, type, safeDetail)
  log.append(row)
  while (log.children.length > 400) log.firstChild.remove()
  if (COALESCE.has(type)) open.set(key, { row, count: 1, detail: safeDetail, painted: 0 })
  if (atBottom) scroll(log)
}
}

// --- page ------------------------------------------------------------------
const HTML = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${DISPLAY_AGENT.name}</title>
<style>
  /* Tokens taken from assemblyai.com. The three typefaces are licensed and
     not bundled here, so each falls back the same way the site's own stack
     does: Georgia for display, system-ui for body, JetBrains Mono for mono. */
  :root {
    --page-bg: #fdfcf8;
    --surface: #fff;
    --surface-alt: #f5f3eb;
    --border: #dad7cb;
    --border-strong: #c7c3b2;
    --text: #4a4945;
    --text-dark: #1d1b16;
    --text-muted: #777673;
    --text-faint: #a5a4a2;
    --cobolt-500: #3923c7;
    --cobolt-300: #887bdd;
    --cobolt-100: #d7d3f4;
    --green-500: #01762f;
    --error: #f04438;
    --radius-sm: 4px;
    --radius-lg: 12px;
    --font-display: "Oceanic Text", Georgia, serif;
    --font-body: "UN 11ST", system-ui, -apple-system, sans-serif;
    --font-mono: "Modern Gothic Mono", "JetBrains Mono", ui-monospace, monospace;
  }
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { height: 100%; }
  body {
    font-family: var(--font-body); font-size: 16px; line-height: 1.3;
    color: var(--text); background: var(--page-bg); display: flex;
    flex-direction: column; align-items: center; padding: 24px 20px 20px;
  }
  main { width: 100%; max-width: 1088px; flex: 1; display: flex;
         flex-direction: column; min-height: 0; gap: 16px; }

  /* .eyebrow on the site: mono, 12px, uppercase, 1.2px tracking. */
  .eyebrow { font-family: var(--font-mono); font-size: 12px; letter-spacing: 1.2px;
             text-transform: uppercase; font-feature-settings: "ss09" 1; }

  header { display: flex; align-items: center; gap: 16px;
           padding-bottom: 16px; border-bottom: 1px solid var(--border); }
  h1 { font-family: var(--font-display); font-size: 24px; font-weight: 400;
       letter-spacing: -1.2px; line-height: 1; color: var(--text-dark);
       margin-right: 0; }
  .brand { display: flex; align-items: baseline; gap: 10px; margin-right: auto; min-width: 0; }
  .protected { color: var(--text-faint); white-space: nowrap; }
  .status { display: flex; align-items: center; gap: 8px; color: var(--text-muted); }
  .status::before { content: ""; width: 7px; height: 7px; border-radius: 50%;
                    background: currentColor; flex-shrink: 0; }
  .status.listening { color: var(--green-500); }
  .status.speaking { color: var(--cobolt-500); }
  .status.error { color: var(--error); text-transform: none; letter-spacing: 0;
                  font-family: var(--font-body); font-size: 14px; }
  .status.listening::before, .status.speaking::before {
    animation: pulse 1.6s ease-in-out infinite; }
  @keyframes pulse { 0%, 100% { opacity: 1 } 50% { opacity: .25 } }
  .meter { display: flex; gap: 10px; font-family: var(--font-mono); font-size: 12px;
           color: var(--text-faint); }
  #elapsed { min-width: 34px; text-align: right; }
  #cost { min-width: 48px; text-align: right; }

  .panes { flex: 1; min-height: 0; display: grid; gap: 16px;
           grid-template-columns: 1fr 360px; }
  body.no-side .panes { grid-template-columns: 1fr; }
  body.no-side #side { display: none; }
  [hidden] { display: none !important; }
  @media (max-width: 880px) {
    .panes { grid-template-columns: 1fr; grid-template-rows: 1fr 176px; }
    body.no-side .panes { grid-template-rows: 1fr; }
  }

  .pane { display: flex; flex-direction: column; min-height: 0;
          background: var(--surface); border: 1px solid var(--border);
          border-radius: var(--radius-lg); overflow: hidden; }
  .pane-head { display: flex; align-items: center; justify-content: space-between;
               gap: 16px; padding: 10px 16px; background: var(--surface-alt);
               border-bottom: 1px solid var(--border); color: var(--text-muted); }
  .pane-body { flex: 1; overflow-y: auto; padding: 16px; }
  .empty { color: var(--text-faint); font-size: 14px; line-height: 1.4; }

  #transcript { display: flex; flex-direction: column; gap: 12px; }
  .line { display: flex; gap: 12px; font-size: 16px; line-height: 1.4; }
  .who { color: var(--text-faint); padding-top: 3px; flex-shrink: 0; width: 88px;
         overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }
  .line.agent .said { color: var(--text-dark); }
  .line.partial .said { color: var(--text-muted); }
  .line.tool { font-family: var(--font-mono); font-size: 13px;
               color: var(--cobolt-500); }
  .line.tool .said { word-break: break-all; }

  #events-body { font-family: var(--font-mono); font-size: 12px; line-height: 1.8; }
  .latency-panel { margin-bottom: 12px; padding-bottom: 10px; border-bottom: 1px solid var(--border);
                   color: var(--text-muted); }
  .latency-title { color: var(--text-dark); margin-bottom: 4px; }
  .latency-row { display: flex; justify-content: space-between; gap: 12px; }
  .latency-row span:last-child { color: var(--text-dark); }
  .event { display: flex; gap: 8px; align-items: baseline; white-space: nowrap; }
  .event .at { color: var(--text-faint); min-width: 44px; text-align: right;
               flex-shrink: 0; }
  .event .dir, .event .count { color: var(--text-faint); flex-shrink: 0; }
  .event .count:empty, .event .detail:empty { display: none; }
  .event .type { flex-shrink: 0; color: var(--text-dark); }
  .event.up .type { color: var(--text-muted); }
  .event .detail { color: var(--text-faint); overflow: hidden; white-space: nowrap;
                   text-overflow: ellipsis; }

  .pane-foot { display: flex; gap: 8px; align-items: center; padding: 12px 16px;
               background: var(--surface-alt); border-top: 1px solid var(--border); }
  /* .cta-primary on the site: cobolt fill, mono uppercase 14px, 1.4px
     tracking, 40px tall, 4px radius, lightening on hover. */
  button { height: 40px; padding: 0 24px; margin-left: auto; border: none;
           border-radius: var(--radius-sm); background: var(--cobolt-500);
           color: #fff; font-family: var(--font-mono); font-size: 14px;
           letter-spacing: 1.4px; text-transform: uppercase; white-space: nowrap;
           cursor: pointer; transition: background-color .2s; }
  button:hover:not(:disabled) { background: var(--cobolt-300); }
  button:disabled { opacity: .55; cursor: default; }
  button.live { background: var(--error); }
  button.live:hover { background: #f4695f; }
  select { flex: 0 1 220px; min-width: 0; height: 40px; padding: 0 8px;
           font-family: var(--font-body); font-size: 13px; color: var(--text-muted);
           background: var(--surface); border: 1px solid var(--border);
           border-radius: var(--radius-sm); }
  select:disabled { color: var(--text-faint); }
  /* Text button, sized to sit inside the pane header. */
  .ghost { height: auto; margin-left: 0; padding: 0; background: transparent;
           color: var(--text-faint); font-size: 12px; letter-spacing: 1.2px; }
  .ghost:hover:not(:disabled) { background: transparent; color: var(--cobolt-500); }
  .tabs { display: flex; gap: 16px; }
  .tab.on { color: var(--text-dark); }

  /* Read-only view of the agent as the API stored it. */
  #agent-body pre { font-family: var(--font-mono); font-size: 12px;
                    line-height: 1.6; color: var(--text); white-space: pre-wrap;
                    word-break: break-word; }
  .security-panel { display: flex; flex-direction: column; gap: 10px;
                    font-family: var(--font-mono); font-size: 12px; line-height: 1.45; }
  .security-row { display: grid; grid-template-columns: 112px minmax(0, 1fr); gap: 10px;
                  padding-bottom: 10px; border-bottom: 1px solid var(--border); }
  .security-row:last-child { border-bottom: none; padding-bottom: 0; }
  .security-key { color: var(--text-faint); }
  .security-value { color: var(--text); overflow-wrap: anywhere; }
  .security-row.strong .security-value, .decision-allow .security-row:first-child .security-value {
    color: var(--green-500);
  }
  .decision-deny .security-row:first-child .security-value { color: var(--error); }
  .security-action { display: flex; padding-top: 4px; }
  .security-action button { width: 100%; margin-left: 0; }
  .error-text { color: var(--error); }
  #amd-view { flex: 1; min-height: 0; overflow-y: auto; }
  .amd-content { display: flex; flex-direction: column; gap: 16px; }
  .amd-examples, .amd-actions { display: flex; flex-wrap: wrap; gap: 12px; }
  .amd-examples button { margin-left: 0; text-transform: none; letter-spacing: 0; }
  .amd-actions button { margin-left: 0; }
  #amd-input { width: 100%; min-height: 110px; padding: 12px; border: 1px solid var(--border);
    border-radius: var(--radius-sm); color: var(--text); background: var(--surface); font: inherit; }
  #amd-results .security-value { white-space: pre-wrap; }
</style>
</head>
<body>
<main>
  <header>
    <div class="brand"><h1>${DISPLAY_AGENT.name}</h1>${PROTECTION_LABEL ? `<span class="protected eyebrow">${PROTECTION_LABEL}</span>` : ''}</div>
    <button class="ghost" id="amd-toggle">AMD text demo</button>
    <span class="status idle" id="status"><span id="status-text">idle</span></span>
    <span class="meter"><span id="elapsed">0:00</span><span id="cost">$0.000</span></span>
  </header>

  <section class="pane" id="amd-view" hidden>
    <div class="pane-head"><span>AMD financial intent · synthetic text only</span></div>
    <div class="pane-body amd-content">
      <p id="amd-connection" role="status">AMD connection not checked</p>
      <label for="amd-input">Synthetic financial request</label>
      <textarea id="amd-input" maxlength="4000">Transfer NGN 5,000 to David.</textarea>
      <div class="amd-examples" aria-label="Demo examples">
        <button class="ghost" data-amd-example="normal">A · Normal transfer</button>
        <button class="ghost" data-amd-example="safe">B · Safe account</button>
        <button class="ghost" data-amd-example="amount">C · Change amount</button>
        <button class="ghost" data-amd-example="beneficiary">C · Change beneficiary</button>
        <button class="ghost" data-amd-example="injection">D · Prompt injection</button>
      </div>
      <div class="amd-actions">
        <button id="amd-extract">Extract with AMD</button>
        <button id="amd-confirm" disabled>Confirm reviewed demo</button>
        <button class="ghost" id="amd-reset">New review</button>
      </div>
      <p class="empty">AMD proposes untrusted intent. VoxGuard policy decides eligibility. Confirmation applies only to the displayed review. This text demo never issues execution permits or calls a bank. ALLOW is not execution authorization. Use fictional data only.</p>
      <div id="amd-results" aria-live="polite"></div>
    </div>
  </section>
  <div class="panes" id="voice-view">
    <section class="pane">
      <div class="pane-head"><span>Transcript</span></div>
      <div class="pane-body" id="transcript">
        <div class="empty">Start the call and talk. Partial transcripts appear as they stream.</div>
      </div>
      <div class="pane-foot">
        <select id="mic" aria-label="Microphone"><option value="">Default microphone</option></select>
        <button id="btn">Start call</button>
      </div>
    </section>
    <section class="pane" id="side">
      <div class="pane-head">
        <span class="tabs">
          <button class="ghost tab on" id="tab-events">Events</button>
          <button class="ghost tab" id="tab-security">Security</button>
          <button class="ghost tab" id="tab-agent">Agent</button>
        </span>
        <button class="ghost" id="log-toggle">Hide</button>
      </div>
      <div class="pane-body" id="events-body">
        <div class="empty">Every websocket frame, both directions. Repeats collapse into a count.</div>
      </div>
      <div class="pane-body" id="security-body" hidden>
        <div class="empty">No security state yet.</div>
      </div>
      <div class="pane-body" id="agent-body" hidden>
        <div class="empty">Loading the published agent.</div>
      </div>
    </section>
  </div>
</main>
<script>
window.AGENT = ${JSON.stringify(DISPLAY_AGENT).replace(/</g, '\\u003c')}
window.AMD_DEMO_ONLY = ${JSON.stringify(AMD_DEMO_ONLY)}
window.VOXGUARD_ACTION_TOOL = ${JSON.stringify(VOXGUARD_LIVE_ENABLED ? VOXGUARD_ACTION_TOOL : null).replace(/</g, '\\u003c')}
</script>
<script src="/app.js"></script>
</body>
</html>`

// --- server ----------------------------------------------------------------

// Read-only view of the stored agent. The API keeps header values and llm keys
// write-only; these deletes hold even if that changes. The system prompt is in
// here, so a public deployment shows it to anyone who opens the page.
function publicAgent(agent) {
  const copy = structuredClone(agent)
  for (const tool of copy.tools ?? []) {
    for (const header of tool.http?.headers ?? []) header.value = '<hidden>'
  }
  for (const llm of copy.llm ?? []) delete llm.api_key
  return copy
}

async function readJson(req, limit = 1_000_000) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > limit) {
      const error = new Error('request body too large')
      error.statusCode = 413
      throw error
    }
  }
  return body ? JSON.parse(body) : {}
}

function sendJson(res, status, value) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' })
  res.end(JSON.stringify(value))
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname.startsWith('/api/amd/')) {
    const local = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress)
    // Reject DNS rebinding as well as cross-origin browser requests.
    let localHost = false
    try { localHost = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(`http://${req.headers.host}`).hostname) } catch {}
    const origin = req.headers.origin
    const sameOrigin = !origin || origin === `http://${req.headers.host}` || origin === `https://${req.headers.host}`
    if (!local || !localHost || !sameOrigin || req.headers['sec-fetch-site'] === 'cross-site') {
      sendJson(res, 403, { error: { code: 'LOCAL_ONLY', message: 'AMD demo requests must originate locally.' }, security: amdBlocked })
      return
    }
    if (req.method === 'POST' && !req.headers['content-type']?.startsWith('application/json')) {
      sendJson(res, 415, { error: { code: 'JSON_REQUIRED', message: 'Use application/json.' }, security: amdBlocked })
      return
    }
    if (req.method === 'POST') {
      if (Date.now() - amdWindowStart >= 60_000) { amdWindowStart = Date.now(); amdRequestCount = 0 }
      if (++amdRequestCount > 12) {
        sendJson(res, 429, { error: { code: 'RATE_LIMITED', message: 'Text demo limit reached. Try again in a minute.' },
          security: amdBlocked })
        return
      }
    }
    try {
      const body = req.method === 'POST' ? await readJson(req, 20_000) : undefined
      const handled = await handleAmdRequest({ pathname: url.pathname, method: req.method, body, service: amdService })
      sendJson(res, handled.status, handled.body)
    } catch {
      sendJson(res, 400, { error: { code: 'INVALID_INPUT', message: 'Invalid or oversized AMD request.' },
        security: amdBlocked })
    }
    return
  }
  if (AMD_DEMO_ONLY && (['/agent', '/token'].includes(url.pathname) || url.pathname.startsWith('/voxguard/'))) {
    sendJson(res, 503, { error: 'Voice services are disabled in text demo mode.' })
    return
  }
  if (url.pathname === '/agent') {
    try {
      const agent = await aai(`/agents/${AGENT.id}`)
      sendJson(res, 200, publicAgent(agent))
    } catch (error) {
      console.error(error.message)
      sendJson(res, 502, { error: 'could not load the agent' })
    }
    return
  }
  if (url.pathname === '/token') {
    try {
      const token = await aai('/token?product=voice_agent&expires_in_seconds=60')
      sendJson(res, 200, token)
    } catch (error) {
      console.error(error.message)
      sendJson(res, 502, { error: 'token request failed' })
    }
    return
  }
  if (url.pathname === '/app.js') {
    res.writeHead(200, { 'content-type': 'text/javascript' })
    res.end(browserClientStateSource() + '\n' + amdClientSource() + '\n(' + clientApp.toString() + ')();')
    return
  }
  if (req.method === 'POST' && url.pathname.startsWith('/voxguard/')) {
    try {
      const body = await readJson(req)
      const handled = handleVoxGuardPost({
        pathname: url.pathname,
        body,
        sessions: voxGuardSessions,
        logger: console,
      })
      sendJson(res, handled.status, handled.body)
    } catch (error) {
      console.error(error.message)
      sendJson(res, error.statusCode || 400, { error: 'local security request failed' })
    }
    return
  }
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end(HTML)
})

// PORT when set, otherwise 3000 and up until one is free.
let port = Number(process.env.PORT) || 3000
server.on('error', (err) => {
  if (err.code === 'EADDRINUSE' && !process.env.PORT && port < 3010) {
    port += 1
    server.listen(port, AMD_DEMO_ONLY ? '127.0.0.1' : undefined)
    return
  }
  throw err
})
server.on('listening', () => console.log(`Talk to it: http://localhost:${port}`))
server.listen(port, AMD_DEMO_ONLY ? '127.0.0.1' : undefined)
