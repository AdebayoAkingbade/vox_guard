'use client'

import { useState } from 'react'
import type { CheckResult } from '../lib/scam-check/check.ts'

export default function ScamCheckPage() {
  const [text, setText] = useState('')
  const [result, setResult] = useState<CheckResult | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    setResult(null)
    try {
      const response = await fetch('/api/check', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
      })
      const body = await response.json()
      if (!response.ok) throw new Error(body.error)
      setResult(body)
    } catch (cause) {
      setError(cause instanceof Error && cause.message ? cause.message : 'The check failed. Treat the message as unverified.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="check">
      <h1>Is someone trying to trick you?</h1>
      <p>Paste the message, or type what the caller is asking you to do. It is checked and not saved.</p>
      <form onSubmit={submit} className="check">
        <label htmlFor="message">Message or call</label>
        <textarea
          id="message"
          maxLength={4000}
          required
          value={text}
          onChange={(event) => {
            setText(event.target.value)
            setResult(null)
          }}
        />
        <button disabled={busy || !text.trim()}>{busy ? 'Checking' : 'Check it'}</button>
      </form>
      {error && <p className="error-text" role="alert">{error}</p>}
      {result && (
        <section className={`verdict ${result.verdict}`} aria-live="assertive">
          <h2>{result.headline}</h2>
          {result.warnings.length > 0 && (
            <ul>
              {result.warnings.map((warning) => (
                <li key={warning.signal}>{warning.explanation}</li>
              ))}
            </ul>
          )}
          <strong>What to do</strong>
          <ul>
            {result.advice.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      )}
    </main>
  )
}
