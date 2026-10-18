# VoxGuard — Voice Action Firewall for Financial AI

**AMD inference: NOT CONNECTED. Live AMD integration work is paused.**
Radeon Cloud registration is blocked and no valid API key is available. No
successful authenticated AMD inference has been verified. Provider tests use
explicit mocks; they are not evidence of AMD model quality or GPU execution.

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

The preserved AMD text-review path uses the coordinator and firewall but has no
permit issuer, gateway or bank connection. Its live provider remains **NOT
CONNECTED**. See [architecture and trust boundaries](docs/ARCHITECTURE.md).

## Run the verified offline demonstration

The runtime has no third-party dependencies. `package.json` declares Node 18+;
verification was performed using Node 26.0.0. Development-only TypeScript and
Node type packages are locked in `package-lock.json`.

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

## Show the AMD unavailable state

In a POSIX shell, explicitly remove provider configuration for this one process:

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL npm run start:amd
```

Open the printed localhost URL. This is the existing application in loopback
text-only mode. Its runtime label `NOT_CONFIGURED` means AMD inference is **NOT
CONNECTED**. Click **Extract with AMD** to show the verified configuration-error
path. Confirmation stays disabled; no provider request, permit or bank call is
made. There is no successful AMD extraction demo available in this release.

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

Last full run: **320 passed, 0 failed, 0 skipped**, comprising the original
269 tests and 51 AMD tests. The full run blocked environment-file content reads;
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
- [Paused AMD adapter status](voxguard/amd/README.md)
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
