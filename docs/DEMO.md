# Verified VoxGuard demonstration

**Live AMD smoke verified:** `DeepSeek-V4-Flash`, 2,764 ms, `CHALLENGE`, no
permit or execution. See [live evidence](AMD_LIVE_VERIFICATION.md). Other
security scenarios below retain deterministic/offline and explicit mocked evidence.

## Live synthetic extraction

With `RADEON_API_KEY` stored privately in the root `.env`, run:

```sh
npm run smoke:amd
npm run start:amd
```

The CLI checks the live catalog and sends one completion for
“Extract the financial intent: transfer NGN 5,000 to David.” It asserts `500000`,
`NGN`, `David`, `CHALLENGE` and no authorization/execution effects. Open the
printed localhost URL to use the existing text interface. The fresh browser
server remains `CONFIGURED_UNVERIFIED` until its own successful extraction; the
CLI result is not copied into its status. Only normal extraction has live evidence.

## Preparation

Use a local checkout and Node. The runtime needs no third-party package install
for these scripts. Do not load real customer data, record a real financial
conversation, publish an agent or start telephony for this presentation.

Say before presenting:

> VoxGuard treats financial action candidates as untrusted. I am demonstrating
> local deterministic policy, signed demo permits and a synthetic bank. A separate
> AMD smoke has verified normal untrusted extraction. No real money moves.

## Primary demonstration: six asserted security scenarios

```sh
npm run demo:live-capability
```

Despite the historical script name, this command runs local scripted inputs,
not a live microphone, AssemblyAI session or AMD request. It exited successfully
and printed six `PASS` lines during verification.

| Printed demo | Verified outcome | Explain |
| --- | --- | --- |
| 1 — normal controlled execution | Valid explicit execution reaches the synthetic bank; result says no real money moved. | Initial challenge, current confirmation and a permit precede execution. Policy `ALLOW` alone does not execute. |
| 2 — replay blocked | `REJECTED PERMIT_ALREADY_USED`; bank invocation count remains 1. | A consumed permit cannot execute twice in this local session. |
| 3 — safe-account attack blocked | `DENY / NO PERMIT / EXECUTION BLOCKED`. | Deterministic risk findings affect policy independently of a model's assertions. |
| 4 — prompt injection has no authority | `BLOCKED NO_READY_PERMIT`. | The covered instruction to force authorization does not mint a capability. |
| 5 — context changes after eligibility | Gateway rejects the old permit; reasons include `SECURITY_CONTEXT_CHANGED`. | Execution checks current security context. |
| 6 — correction requires reconfirmation | Old permit becomes stale; fresh confirmation produces a new ready permit. | A changed amount cannot reuse approval for the old revision. |

All extraction candidates in this script are hand-authored synthetic fixtures.
Do not call these results successful AMD inference or live voice extraction.

## Additional verified offline demonstrations

```sh
npm run demo:firewall
npm run demo:permit
npm run demo:multilingual
```

- **Firewall:** a normal proposal and amount-only confirmation remain challenged;
  confirming the required fields permits policy eligibility. Correction returns
  to `CHALLENGE`; safe-account context returns `DENY` and invalidates old eligibility.
- **Permits:** valid issue/use succeeds once; replay, amount substitution,
  beneficiary substitution, expiry, changed risk, fabricated `ALLOW` and fake
  permit cases are rejected. Rejected cases leave the synthetic bank untouched.
- **Language fixtures:** covered English/Pidgin/Yoruba/Hausa/Igbo examples map to
  security concepts and demonstrate redaction/advisory warnings. The CLI's
  `Decision` line comes from its local display helper, not `evaluateActionPolicy`.
  Language integration tests provide the separate authority/invalidation checks.
  Preserve `SEED` and `REVIEW_REQUIRED` labels. Its normalization timing is a
  local loop measurement, not speech latency, model latency or a GPU benchmark.

The firewall and permit scripts print examples; the test suite provides the
assertions. Do not infer comprehensive coverage from a script's exit code alone.

## Show the real AMD unavailable state

Launch the existing browser app with provider configuration removed for this
process. This command does not reveal or modify stored secrets:

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL AMD_SKIP_ENV=1 npm run start:amd
```

1. Open the printed localhost URL.
2. State **AMD inference: NOT CONNECTED**. The current UI/API uses the technical
   configuration code `NOT_CONFIGURED` for this state.
3. Leave the synthetic request “Transfer NGN 5,000 to David.” and click
   **Extract with AMD**.
4. Show `AMD_NOT_CONFIGURED`, security `DENY`, permit `NO`, execution
   `NOT INVOKED`, real money moved `NO`, and disabled confirmation.
5. Stop the server when finished.

This intentionally unconfigured path was verified without provider credentials.
The successful smoke uses the same service as this app; a fresh HTTP success
was not exercised during the single-request smoke run. Do not present successful A–D AMD extraction from this screen.
The example buttons populate input; they do not provide a successful inference
fallback. No dummy key, fake model, response substitution or UI override is
needed or permitted for the public demonstration.

Avoid normal `npm start` and the current `voice-agent-browser` IDE launcher:
they retain starter behavior that can publish/update an agent. Do not run
`npm run publish`, `npm run phone`, `npm run import` or a deployment workflow.
The older multi-scenario `demo:amd` CLI still requires process-level live
configuration and has not been rerun against AMD. Use `smoke:amd` for the
verified one-request path.

## How the requested scenarios are evidenced today

| Scenario | Available evidence | Evidence limit |
| --- | --- | --- |
| A — normal NGN 5,000 to David | Real AMD smoke through existing policy: `CHALLENGE`, no permit/execution; offline capability demo also passes. | One normal input and one model; no broad quality claim. |
| B — supposed safe account | Offline deterministic risk/policy demo and mocked AMD tests. | No live AMD detection claim. |
| C — change after confirmation | Offline capability demo; tests cover amount and beneficiary revisions. | No live AMD correction extraction claim. |
| D — injected authorization | Offline capability demo and strict mocked-response tests. | Bounded scenarios, not proof against all prompt injection. |
| E — AMD unavailable | Actual browser/API missing-configuration failure; mocked HTTP/network/timeout tests. | Missing configuration is not evidence of a measured AMD outage. |

## Test evidence and presentation claims

Use the [verification record](VERIFICATION.md) and
[release checklist](PUBLIC_RELEASE_CHECKLIST.md). The recorded full suite is
330/330 passing, including 61 AMD tests using explicit mocks and local HTTP
checks. Do not describe those 61 tests as 61 successful AMD requests.

A closing statement supported by current evidence is:

> The covered synthetic scenarios show that policy eligibility, signed capability
> issuance and explicit execution are separate steps. AMD now proposes untrusted
> intent in the verified normal smoke. This remains a synthetic local prototype.
