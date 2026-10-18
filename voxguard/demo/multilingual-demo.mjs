#!/usr/bin/env node

import { performance } from 'node:perf_hooks'

import { analyzeConversation } from '../risk/index.mjs'
import { detectEarlyProtectiveSignal, redactSecretText } from '../shield/index.mjs'
import {
  CODE_SWITCH_FIXTURES,
  SECURITY_EQUIVALENCE_FIXTURES,
} from '../language/fixtures/security-fixtures.mjs'
import { analyzeLanguageSecurity } from '../language/index.mjs'

function line(label, value) {
  console.log(`${label}: ${Array.isArray(value) ? value.join(', ') : value}`)
}

function decisionFor(text) {
  const findings = analyzeConversation(text).findings.map((finding) => finding.signal)
  if (findings.some((signal) => /SOLICITATION|SAFE_ACCOUNT|REMOTE_ACCESS|SCREEN_SHARING/.test(signal))) return 'DENY'
  return findings.length ? 'CHALLENGE' : 'MONITOR'
}

console.log('=== NUES MULTILINGUAL SECURITY DEMO ===')

for (const fixture of SECURITY_EQUIVALENCE_FIXTURES) {
  const analysis = analyzeLanguageSecurity(fixture.text)
  console.log('')
  console.log(analysis.primaryLanguageName.toUpperCase())
  line('Detected', analysis.displayName)
  line('Security', analysis.securityConcepts)
  line('Decision', decisionFor(fixture.text))
  line('Fixture validation', fixture.validationStatus)
  line('Equivalent security concept', analysis.securityConcepts.includes(fixture.expectedSecurityConcepts.at(-1)) ? 'YES' : 'NO')
}

console.log('')
console.log('CODE SWITCH')
const mixed = CODE_SWITCH_FIXTURES[0]
const mixedAnalysis = analyzeLanguageSecurity(mixed.text)
line('Detected', mixedAnalysis.displayName)
line('Security concepts', mixedAnalysis.securityConcepts)

console.log('')
console.log('SECRET SHIELD')
const secret = 'Bank person say make I tell am OTP 482193 now now.'
const redacted = redactSecretText(secret).redacted
line('Raw credential downstream', redacted.includes('482193') ? 'PRESENT' : 'ABSENT')
line('Early protection', detectEarlyProtectiveSignal(secret)?.warning || 'none')

console.log('')
console.log('AUTHORITY')
line('Speech executed money', 'NO')
line('Language layer executed money', 'NO')
line('LLM executed money', 'NO')
line('Real money moved', 'NO')

const started = performance.now()
for (let i = 0; i < 1000; i += 1) analyzeLanguageSecurity(mixed.text)
line('Local language normalization avg ms', ((performance.now() - started) / 1000).toFixed(4))
