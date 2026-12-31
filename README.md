# VoxGuard — Voice Action Firewall for Financial AI

**AMD Token Factory: live inference verified on 2026-10-18.** The server-only
smoke test used `DeepSeek-V4-Flash`, extracted the synthetic NGN 5,000 transfer
to David in **2,764 ms**, and passed it to existing policy, which returned
`CHALLENGE`. No permit, authentication or execution was granted. This is one
successful request measurement, not a performance benchmark or a GPU attestation.

VoxGuard separates an untrusted financial action proposal from deterministic
policy and controlled execution. The repository builds on the AssemblyAI
JavaScript voice-agent starter. Its bank, beneficiaries and transactions are
synthetic; no real money moves.

## Verified behavior

- Policy returns `ALLOW`, `CHALLENGE` or `DENY` for the covered synthetic cases.
- Amount and beneficiary confirmation bind to a proposal revision. Covered
  corrections and new risk invalidate previous eligibility.
- A separate server-side issuer creates scoped, signed execution permits.
  The gateway rejects the tested forged, modified, expired and replayed permits.
- Explicit synthetic execution goes through the gateway. Policy `ALLOW` alone
  does not execute a transaction.
- Secret Shield redacts covered credential patterns. Deterministic risk and
  language fixtures cover the scenarios documented in the tests.
- The existing browser app can start in text-only mode without initializing
  AssemblyAI. With AMD configuration absent, it reports `NOT_CONFIGURED` and
  extraction returns a safe `DENY` error with no permit or execution.

These are local test and synthetic-demo results, not a production security
certification or a claim that all attacks are prevented. See the
[verification record](docs/VERIFICATION.md) for evidence and limits.

## Architecture

```mermaid
flowchart LR
    I[Untrusted input and action candidate] --> C[Local coordinator and risk findings]
    C --> F[Deterministic firewall]
    F -->|CHALLENGE or DENY| S[No execution]
    F -->|ALLOW: eligibility only| P[Trusted permit issuer]
    P --> E[Explicit execution request]
    E --> G[Gateway validates current scope and permit]
    G --> B[Synthetic bank]
```

The AMD text-review path uses the coordinator and firewall but has no permit
issuer, gateway or bank connection. See [architecture and trust boundaries](docs/ARCHITECTURE.md).

## Run the web app

Requires Node 22.18 or newer. The app is Next.js and TypeScript.

```sh
npm ci
npm run dev
```

- `/` is the scam check. Paste a suspicious message and get a plain warning. It
  needs no API key and stores nothing. It only recognises known patterns, so
  "no warning signs" does not mean a message is safe.
- `/console` is the voice console and AMD text demo.

For production use `npm run build`, then `npm start`. Both bind to localhost.
Sessions and rate limits are held in memory, so run one instance. TypeScript
`strict` mode is off for now.

## Run the verified offline demonstration

These scripts run directly on Node, without a build.

```sh
npm run demo:live-capability
npm run demo:firewall
npm run demo:permit
npm run demo:multilingual
```

The capability demo asserts six scenarios: normal controlled synthetic
execution, replay rejection, safe-account denial, injection without authority,
changed-risk rejection and correction requiring reconfirmation. These scripts
use fixed synthetic data, local policy and scripted candidates. They do not
call AMD or demonstrate live voice extraction.

Follow the [demo instructions](docs/DEMO.md) for expected output and a short
presentation script. The language CLI illustrates seed fixtures and uses a
local display helper for its `Decision` line; use the capability demo and tests
for actual firewall/gateway evidence. Yoruba, Hausa and Igbo fixtures remain
`REVIEW_REQUIRED`; Nigerian Pidgin coverage is seeded rather than complete.

## Run the live AMD text demonstration

Keep `RADEON_API_KEY` in the private root `.env` or server environment. The
server-only loader selects only AMD settings and never writes the file. The
[official Token Factory example](https://amd-aim.github.io/radeon-cloud-docs/guides/model-apis/)
supplies the public defaults `AMD_BASE_URL=https://developer.amd.com.cn/radeon/api/v1`
and `AMD_MODEL=DeepSeek-V4-Flash`; explicit server settings override defaults.

```sh
npm run smoke:amd
npm run start:amd
```

The smoke test checks the live model catalog and sends exactly one synthetic
completion per run, with no automatic retries or model fallback. It asserts
the extracted financial fields, `CHALLENGE` and no execution. The text-only
application reuses the existing page and `POST /api/amd/intent`. A newly started
server reports `CONFIGURED_UNVERIFIED` until its own first successful inference;
the CLI's success is not copied into that server's connection state.

## Show the AMD unavailable state

In a POSIX shell, explicitly remove provider configuration for this one process:

```sh
RADEON_API_KEY= npm run start:amd
```

Open the printed localhost URL. This is the existing application in loopback
text-only mode. Its runtime label `NOT_CONFIGURED` means AMD inference is **NOT
CONNECTED**. Click **Extract with AMD** to show the verified configuration-error
path. Confirmation stays disabled; no provider request, permit or bank call is
made. This intentionally offline view is separate from the verified live smoke test.

Do not use `npm start`, the IDE's `voice-agent-browser` launch configuration,
`npm run publish`, `npm run phone` or the Render blueprint for this offline
presentation. The original starter's normal startup can create/update an
AssemblyAI agent when a stored ID is missing. Those paths are preserved but
were not live-verified during this release preparation.

## Tests and checks

```sh
npm ci --ignore-scripts
npm test
npm run test:amd
npm run typecheck
npm run build
```

Last full run: **330 passed, 0 failed, 0 skipped**, comprising the original
269 tests and 61 AMD tests. The full run blocked environment-file content reads;
two existing configuration tests otherwise invoke the agent-specific loader.
The AMD HTTP test needs loopback binding permission in restricted environments.
The AMD suite uses mocked provider responses and failures, not live inference.

Type checking covers the new adapter, review service and AMD HTTP handler, not
the entire legacy codebase. Build validation checks ESM syntax and generated
browser JavaScript; the application has no compiled bundle.

## Release status and documentation

- [Architecture and known limitations](docs/ARCHITECTURE.md)
- [Verified demo instructions](docs/DEMO.md)
- [Verification record](docs/VERIFICATION.md)
- [Public-release checklist](docs/PUBLIC_RELEASE_CHECKLIST.md)
- [AMD adapter and smoke-test status](voxguard/amd/README.md)
- [Browser modes](deployment/browser/README.md)

Public-release review remains pending, including license/attribution and Git
history review. No push, agent publication or deployment is part of this work.
Do not include real credentials, customer data, private transcripts or recordings
in a submission. See the checklist for exclusions and claims that lack evidence.

## Origin

Based on the [AssemblyAI JavaScript voice-agent starter](https://github.com/AssemblyAI/voice-agent-starter-js).
Agent configurations and inherited browser/telephony utilities remain in the
repository. Their presence is not a claim that every external integration was
configured or live-tested for this release.

## Sign-in

Set `VOXGUARD_PASSWORD` (at least 12 characters) to require sign-in for the
voice console and every route that spends your API keys. Without it, only local
requests work, and a deployment stays closed. A session lasts 8 hours; changing
the password ends all sessions. The scam check page stays public.
