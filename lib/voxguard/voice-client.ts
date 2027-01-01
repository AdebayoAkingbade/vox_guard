// @ts-nocheck -- DOM controller ported unchanged from the old server.mjs; typing it is a follow-up.
'use client'

import {
  CLIENT_EXECUTION_REASONS,
  buildAssemblyAIToolSessionUpdate,
  describeAssemblyAISessionUpdate,
  redactAssemblyAIErrorText,
  createAssemblyAISessionStartupState,
  makeVoxGuardBlockedExecution,
  deactivateVoxGuardSnapshot,
  deriveVoxGuardExecutionDisplay,
  deriveVoxGuardSecurityRenderState,
  safeVoxGuardErrorMessage,
  createToolResultTracker,
  redactClientSecretText,
  redactClientPayload,
  safeDebugDetail,
  shouldRenderTranscriptLine,
  formatToolTelemetry,
  createClientLatencyTracker,
  createClientEarlyProtectiveMonitor,
} from './client-state.ts'
import { setupAmdDemo } from './amd-client.ts'

export function startConsole() {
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

return () => {
  stop()
  navigator.mediaDevices?.removeEventListener?.('devicechange', listMics)
}
}
