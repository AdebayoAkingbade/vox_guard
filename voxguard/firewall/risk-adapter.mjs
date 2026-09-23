import { RISK_SIGNALS, SECRET_SOLICITATION_SIGNALS } from '../risk/index.mjs'
import { riskFindingReference, stableFingerprint } from './evidence.mjs'

const KNOWN_SIGNALS = new Set(Object.values(RISK_SIGNALS))

export function adaptRiskFindings(input = []) {
  if (!Array.isArray(input)) {
    return {
      malformed: true,
      findings: [],
      signals: new Set(),
      references: [],
      securityContextFingerprint: stableFingerprint({ malformed: true }),
    }
  }

  const findings = []
  const references = []
  const signals = new Set()
  let malformed = false

  input.forEach((finding, index) => {
    if (!finding || typeof finding !== 'object' || !KNOWN_SIGNALS.has(finding.signal)) {
      malformed = true
      return
    }
    findings.push(finding)
    references.push(riskFindingReference(finding, index))
    signals.add(finding.signal)
  })

  return {
    malformed,
    findings,
    signals,
    references,
    hasSafeAccountPattern: signals.has(RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER),
    hasCredentialSolicitation: SECRET_SOLICITATION_SIGNALS.some((signal) => signals.has(signal)),
    hasRemoteAccessContext:
      signals.has(RISK_SIGNALS.REMOTE_ACCESS_REQUEST) || signals.has(RISK_SIGNALS.SCREEN_SHARING_REQUEST),
    hasMaterialSocialEngineering:
      signals.has(RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER) ||
      signals.has(RISK_SIGNALS.SECRECY_PRESSURE) ||
      (signals.has(RISK_SIGNALS.BANK_IMPERSONATION) && signals.has(RISK_SIGNALS.URGENCY_PRESSURE)) ||
      (signals.has(RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT) &&
        (signals.has(RISK_SIGNALS.BANK_IMPERSONATION) ||
          signals.has(RISK_SIGNALS.URGENCY_PRESSURE) ||
          signals.has(RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT))),
    securityContextFingerprint: stableFingerprint({
      malformed,
      references,
      signals: [...signals].sort(),
    }),
  }
}
