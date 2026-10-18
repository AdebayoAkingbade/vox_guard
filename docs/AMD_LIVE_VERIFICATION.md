# AMD Token Factory live smoke evidence

Verified at **2026-10-18 10:19:24 UTC (11:19:24 WAT)** using the real provider
transport, not a mock. Credentials were loaded privately at runtime and were not
printed, copied into source or changed.

| Item | Observed result |
| --- | --- |
| Official example | https://amd-aim.github.io/radeon-cloud-docs/guides/model-apis/ |
| Official catalog reference | https://amd-aim.github.io/radeon-cloud-docs/api/models/ |
| Base URL | `https://developer.amd.com.cn/radeon/api/v1` |
| Requested catalog model | `DeepSeek-V4-Flash` |
| Returned backend model | `self-dploy/DeepSeek-V4-Flash` |
| Connection in smoke process | `CONNECTED`, `realInference: true` |
| Exact synthetic user message | `Extract the financial intent: transfer NGN 5,000 to David.` |
| Parsed proposal | `TRANSFER_REQUEST`, `amountMinor: 500000`, `currency: NGN`, `beneficiaryAlias: David`, `riskSignals: []`, `uncertain: false` |
| Independent policy | `CHALLENGE` |
| Permit / execution / authentication / real money | All false |
| Completion latency | **2,764 ms**, wall clock around the provider request and parsing; catalog request excluded |

The smoke invokes `createAmdIntentService`, the same untrusted-intent service
used by the existing application's `/api/amd/intent` route. It does not confirm
the review or import banking/permit components. One successful normal request
does not establish model quality, fraud recall, GPU hardware identity or latency
distribution.

## Live catalog identifiers

The authenticated `/models` response listed:

`Clef`, `d3`, `d3-flash`, `DeepSeek-V4.1-Flash`, `DeepSeek-V4-Flash`,
`DeepSeek-V4-Flash-Vision-Exp`, `Gemma-4-31B-IT`, `GLM-5.3-Flash`,
`MiMo-V2.6-Flash`, `MinerU2.5-Pro`, `MiniCPM5-2B`, `MiniCPM-V-4.7-1B`,
`MiniCPM-V-4.7-35B-A3B`, `OmniVoice`, `Qwen3.8-27B`, `Qwen3.8-Flash-Next`.

Only `DeepSeek-V4-Flash` was exercised for inference. Catalog membership is not
evidence that each model was tested. The catalog may change.

## Attempts and compatibility fix

The first sandboxed run could not reach the catalog and sent no completion.
Two authenticated completion attempts were rejected by the preexisting strict
model-identity check because the response used a backend-prefixed identifier.
Neither rejected attempt authorized or executed anything. A third authenticated
attempt succeeded after adding the exact observed identifier mapping and
requesting the documented JSON output mode. Each smoke run sends at most one
completion, with no automatic retry, model substitution or mocked fallback.

The application starts a separate process; its status remains
`CONFIGURED_UNVERIFIED` until its own successful request. This document is a
historical verification record, not a persistent live-health assertion.

## Regression results after the fix

- Full suite: **330 passed, 0 failed, 0 skipped, 0 cancelled, 0 todo**.
- Original tests retained: **269**. AMD tests: **61** (explicit provider mocks).
- Type check: exit 0, covering the new AMD modules and HTTP handler.
- Build: exit 0, **67 ESM files** and generated browser JavaScript validated.

The full regression run blocked real environment-file reads. No security
policy, permit/replay implementation, existing test, voice configuration or
real banking integration was modified. No push or deployment was performed.
