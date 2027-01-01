# Verification record

Evidence recorded on 2026-10-18 (WAT) during the repository audit/integration
session. Documentation preparation preserves the implementation and tests.

**AMD Token Factory live smoke now verified.** The initial registration/configuration
blocker was resolved by a privately supplied API key. At 10:19:24 UTC, the real
`DeepSeek-V4-Flash` request succeeded in 2,764 ms and reached policy `CHALLENGE`
without a permit, authentication or execution. See [live evidence](AMD_LIVE_VERIFICATION.md).
No GPU hardware attestation, independent security audit or certification is claimed.

## Completed checks

| Check | Actual result | Scope/limits |
| --- | --- | --- |
| Original test baseline | 269 passed; 0 failed; 0 skipped. | Existing security, live-state and browser contracts; no live provider inference. |
| Final full suite | **330 passed; 0 failed; 0 skipped; 0 cancelled; 0 todo.** | Original 269 plus 61 AMD tests. Final run used the package test globs with explicit TAP reporting and an environment-file read guard. |
| AMD suite | **61 passed as part of the full suite; 0 failed; 0 skipped.** | Mocked responses/failures, strict contracts, policy-only reviews and local HTTP integration. No authenticated AMD calls. |
| `npm run typecheck` | Exit 0. | New adapter, review service and AMD HTTP handler; not all legacy JavaScript. |
| `npm run build` | Exit 0: 67 ESM files and generated browser JavaScript validated. | Syntax/generation validation; no bundler, deployment or emitted production artifact. |
| `git diff --check` | Passed. | Whitespace check, not a secret/history scan. |
| Actual browser missing-configuration path | Passed; no browser JavaScript errors. | Existing app starts text-only, displays `NOT_CONFIGURED`, and extraction returns safe `DENY` with confirmation disabled. |
| UI success-path QA | Passed; no browser JavaScript errors. | Explicitly mocked test transport: challenge, separate policy confirmation, corrected-scope challenge, safe-account denial and injection without bypass. Not real AMD inference. |
| Initial real-provider CLI attempt | Exit 1, `AMD_NOT_CONFIGURED`. | Historical configuration failure before an inference request. |
| Current `npm run smoke:amd` | Exit 0, `CONNECTED`, real inference, 2,764 ms, `CHALLENGE`, no permit or execution. | One successful synthetic request through the existing review service; see the live evidence record for preceding rejected compatibility attempts. |
| Current text-only startup | HTTP 200 status, model `DeepSeek-V4-Flash`, `CONFIGURED_UNVERIFIED`; `/agent` and `/token` return 503. | AMD settings privately loaded; this new process has not sent its own completion. |

The HTTP integration check also covers disabled voice/session routes in text-only
mode, nonlocal-origin/Host rejection, JSON requirements, oversized/malformed
requests and rate limiting. A restricted sandbox denied loopback binding; the
successful HTTP runs used permission to bind localhost. No external deployment
was involved.

The full suite's read guard prevented `.env` and agent-specific environment-file
content from being loaded by configuration tests. Existing source and tests were
not edited to bypass failures. The ordinary `npm test` command retains its
original agent-loader behavior for those tests; a credential-free checkout is
recommended for public reproduction.

## Offline demos rechecked during documentation preparation

All four commands below exited 0 and use fixed synthetic inputs without provider
or real banking calls. The output is evidence of the covered local cases only.

| Command | Observed evidence |
| --- | --- |
| `npm run demo:live-capability` | Six `PASS` scenarios; synthetic execution once, replay rejection, safe-account block, injection without authority, changed-risk rejection and correction requiring fresh confirmation. |
| `npm run demo:firewall` | Normal challenge → field confirmation → policy allow; correction challenge; new social-engineering evidence denies and invalidates prior eligibility. |
| `npm run demo:permit` | Valid permit issued/accepted; replay rejected; amount/beneficiary substitution, expiry, changed risk, fake decision and fake permit rejected. |
| `npm run demo:multilingual` | Covered security concepts, code-switch metadata, synthetic-secret redaction and advisory warning printed with fixture validation labels. Its `Decision` line is a local display helper. |

The capability demo includes assertions. The firewall, permit and language CLI
outputs are supplemented by assertions in the test suite; an exit code alone
does not establish all displayed security properties.

## Not established

- General model quality, broad structured-output reliability or a live latency
  distribution. One model, one normal synthetic completion and the live catalog
  are verified in the linked evidence record.
- AMD GPU execution, ROCm deployment, GPU benchmarking or an AMD-accelerated
  end-to-end demonstration.
- Current live microphone/AssemblyAI operation or Twilio telephony for this
  release. Existing configurations and utilities are preserved.
- Real banking execution, identity/account ownership verification, compliance
  certification, production fraud detection or comprehensive attack resistance.
- Complete language support or native review for Yoruba, Hausa and Igbo seeds.
- Durable/distributed replay prevention or production financial exactly-once
  behavior across restarts and failures.
- A cleared public-release secret/history/license review. Ignore rules and
  passing tests do not establish those conditions.

## Known confirmation finding

The read-only audit supplied a wrong `CONFIRMATION` candidate for “Do not
proceed” and “Yes, actually no, cancel that transfer.” The existing voice
coordinator produced policy `ALLOW` and a `READY` permit in those probes; no
execution was invoked. This limitation remains unchanged. The AMD extraction
contract rejects model-produced confirmation, and its separate human control
does not issue permits. See [architecture](ARCHITECTURE.md) for the boundary.

## Reproduction and evidence handling

Use a credential-free checkout with dependencies from the lockfile for checks:

```sh
npm ci --ignore-scripts
npm test
npm run test:amd
npm run typecheck
npm run build
```

`npm ci` may need registry access; it is setup, not a live inference test. Runtime
demos do not require a dependency installation. Keep test output synthetic and
review screenshots before publication. Do not publish raw environment values,
headers, signed permits or private session dumps. Preserve the distinction
between local deterministic evidence, mocked provider QA and unverified live
services when preparing submission text or video.
