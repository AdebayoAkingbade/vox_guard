import {
  PRESSURE_SIGNALS,
  RECOMMENDED_POLICY,
  RISK_SIGNALS,
  SECRET_SOLICITATION_SIGNALS,
  SEVERITY,
} from './taxonomy.mjs'

const SEVERITY_ORDER = [SEVERITY.LOW, SEVERITY.MEDIUM, SEVERITY.HIGH, SEVERITY.CRITICAL]

function includesAny(signals, candidates) {
  return candidates.some((signal) => signals.has(signal))
}

function highestSeverity(findings) {
  return findings.reduce((highest, finding) => {
    const currentIndex = SEVERITY_ORDER.indexOf(finding.severity)
    const highestIndex = SEVERITY_ORDER.indexOf(highest)
    return currentIndex > highestIndex ? finding.severity : highest
  }, SEVERITY.LOW)
}

export function assessConversation(findings) {
  const signals = new Set(findings.map((finding) => finding.signal))
  const appliedRules = []

  if (!findings.length) {
    return {
      riskLevel: SEVERITY.LOW,
      recommendedPolicy: RECOMMENDED_POLICY.CONTINUE_MONITORING,
      signalCount: 0,
      signals: [],
      appliedRules: ['No deterministic risk signals were detected.'],
      protectiveRecommendation: 'Continue monitoring and ask a short clarification if the situation is unclear.',
    }
  }

  if (includesAny(signals, SECRET_SOLICITATION_SIGNALS)) {
    appliedRules.push('Direct credential or secret solicitation requires an immediate protective warning.')
    return {
      riskLevel: SEVERITY.CRITICAL,
      recommendedPolicy: RECOMMENDED_POLICY.IMMEDIATE_PROTECTIVE_WARNING,
      signalCount: findings.length,
      signals: [...signals],
      appliedRules,
      protectiveRecommendation: 'Do not disclose the requested secret. End the interaction and verify through an official channel.',
    }
  }

  if (
    signals.has(RISK_SIGNALS.SAFE_ACCOUNT_TRANSFER) ||
    (signals.has(RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT) && includesAny(signals, PRESSURE_SIGNALS))
  ) {
    appliedRules.push('Money movement combined with a safe-account or pressure signal is critical.')
    return {
      riskLevel: SEVERITY.CRITICAL,
      recommendedPolicy: RECOMMENDED_POLICY.IMMEDIATE_PROTECTIVE_WARNING,
      signalCount: findings.length,
      signals: [...signals],
      appliedRules,
      protectiveRecommendation: 'Do not move money. Use the bank app, card number, or official website to verify independently.',
    }
  }

  if (
    includesAny(signals, [RISK_SIGNALS.REMOTE_ACCESS_REQUEST, RISK_SIGNALS.SCREEN_SHARING_REQUEST]) &&
    includesAny(signals, PRESSURE_SIGNALS)
  ) {
    appliedRules.push('Remote access or screen sharing combined with pressure is critical.')
    return {
      riskLevel: SEVERITY.CRITICAL,
      recommendedPolicy: RECOMMENDED_POLICY.IMMEDIATE_PROTECTIVE_WARNING,
      signalCount: findings.length,
      signals: [...signals],
      appliedRules,
      protectiveRecommendation: 'Do not grant access or share the screen. Verify through an official channel.',
    }
  }

  if (
    includesAny(signals, [
      RISK_SIGNALS.ACCOUNT_SUSPENSION_THREAT,
      RISK_SIGNALS.REMOTE_ACCESS_REQUEST,
      RISK_SIGNALS.SCREEN_SHARING_REQUEST,
      RISK_SIGNALS.SECRECY_PRESSURE,
      RISK_SIGNALS.SUSPICIOUS_MONEY_MOVEMENT,
    ])
  ) {
    appliedRules.push('A high-impact risk signal was detected without enough evidence to call it critical.')
    return {
      riskLevel: SEVERITY.HIGH,
      recommendedPolicy: RECOMMENDED_POLICY.INDEPENDENT_VERIFICATION,
      signalCount: findings.length,
      signals: [...signals],
      appliedRules,
      protectiveRecommendation: 'Pause the interaction and verify independently before taking action.',
    }
  }

  if (includesAny(signals, PRESSURE_SIGNALS) && signals.size >= 2) {
    appliedRules.push('Multiple pressure signals combine to high risk.')
    return {
      riskLevel: SEVERITY.HIGH,
      recommendedPolicy: RECOMMENDED_POLICY.INDEPENDENT_VERIFICATION,
      signalCount: findings.length,
      signals: [...signals],
      appliedRules,
      protectiveRecommendation: 'Verify independently before continuing.',
    }
  }

  const riskLevel = highestSeverity(findings)
  appliedRules.push('Risk level follows the highest detected signal severity.')
  return {
    riskLevel,
    recommendedPolicy:
      riskLevel === SEVERITY.MEDIUM
        ? RECOMMENDED_POLICY.ASK_CLARIFYING_QUESTION
        : RECOMMENDED_POLICY.CONTINUE_MONITORING,
    signalCount: findings.length,
    signals: [...signals],
    appliedRules,
    protectiveRecommendation:
      riskLevel === SEVERITY.MEDIUM
        ? 'Ask a short clarification about what the caller wants the user to do next.'
        : 'Continue monitoring.',
  }
}
