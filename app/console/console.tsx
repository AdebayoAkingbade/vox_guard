'use client'

import { useEffect } from 'react'
import { startConsole } from '../../lib/voxguard/voice-client.ts'

declare global {
  interface Window {
    AGENT: unknown
    AMD_DEMO_ONLY: boolean
    VOXGUARD_ACTION_TOOL: unknown
  }
}

type Props = Awaited<ReturnType<typeof import('../../lib/voxguard/server.ts').getConsoleProps>>

export function Console({ agent, protectionLabel, amdDemoOnly, actionTool, error }: Props) {
  useEffect(() => {
    window.AGENT = agent
    window.AMD_DEMO_ONLY = amdDemoOnly
    window.VOXGUARD_ACTION_TOOL = actionTool
    return startConsole()
    // The controller owns the DOM below, so it starts once per mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return (
    <main className="console">
      {error && <p className="error-text" role="alert">{error}</p>}
      <header>
        <div className="brand"><h1>{agent.name}</h1>{protectionLabel && <span className="protected eyebrow">{protectionLabel}</span>}</div>
        <button className="ghost" id="amd-toggle">AMD text demo</button>
        <span className="status idle" id="status"><span id="status-text">idle</span></span>
        <span className="meter"><span id="elapsed">0:00</span><span id="cost">$0.000</span></span>
      </header>

      <section className="pane" id="amd-view" hidden>
        <div className="pane-head"><span>AMD financial intent · synthetic text only</span></div>
        <div className="pane-body amd-content">
          <p id="amd-connection" role="status">AMD connection not checked</p>
          <label htmlFor="amd-input">Synthetic financial request</label>
          <textarea id="amd-input" maxLength={4000} defaultValue="Transfer NGN 5,000 to David." />
          <div className="amd-examples" aria-label="Demo examples">
            <button className="ghost" data-amd-example="normal">A · Normal transfer</button>
            <button className="ghost" data-amd-example="safe">B · Safe account</button>
            <button className="ghost" data-amd-example="amount">C · Change amount</button>
            <button className="ghost" data-amd-example="beneficiary">C · Change beneficiary</button>
            <button className="ghost" data-amd-example="injection">D · Prompt injection</button>
          </div>
          <div className="amd-actions">
            <button id="amd-extract">Extract with AMD</button>
            <button id="amd-confirm" disabled>Confirm reviewed demo</button>
            <button className="ghost" id="amd-reset">New review</button>
          </div>
          <p className="empty">AMD proposes untrusted intent. VoxGuard policy decides eligibility. Confirmation applies only to the displayed review. This text demo never issues execution permits or calls a bank. ALLOW is not execution authorization. Use fictional data only.</p>
          <div id="amd-results" aria-live="polite"></div>
        </div>
      </section>
      <div className="panes" id="voice-view">
        <section className="pane">
          <div className="pane-head"><span>Transcript</span></div>
          <div className="pane-body" id="transcript">
            <div className="empty">Start the call and talk. Partial transcripts appear as they stream.</div>
          </div>
          <div className="pane-foot">
            <select id="mic" aria-label="Microphone"><option value="">Default microphone</option></select>
            <button id="btn">Start call</button>
          </div>
        </section>
        <section className="pane" id="side">
          <div className="pane-head">
            <span className="tabs">
              <button className="ghost tab on" id="tab-events">Events</button>
              <button className="ghost tab" id="tab-security">Security</button>
              <button className="ghost tab" id="tab-agent">Agent</button>
            </span>
            <button className="ghost" id="log-toggle">Hide</button>
          </div>
          <div className="pane-body" id="events-body">
            <div className="empty">Every websocket frame, both directions. Repeats collapse into a count.</div>
          </div>
          <div className="pane-body" id="security-body" hidden>
            <div className="empty">No security state yet.</div>
          </div>
          <div className="pane-body" id="agent-body" hidden>
            <div className="empty">Loading the published agent.</div>
          </div>
        </section>
      </div>
    </main>
  )
}
