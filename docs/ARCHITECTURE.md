# VoxGuard architecture and trust boundaries

Release evidence date: 2026-10-18 (WAT).

**AMD Token Factory live smoke verified:** `DeepSeek-V4-Flash` returned a
validated synthetic proposal in 2,764 ms on 2026-10-18. Existing policy returned
`CHALLENGE`; no permit or execution occurred. See [live evidence](AMD_LIVE_VERIFICATION.md).

## Existing financial action path

```mermaid
flowchart TD
    V[AssemblyAI transcript and model tool candidate] --> U[Untrusted inputs]
    U --> R[Secret Shield and deterministic risk analysis]
    R --> C[Local coordinator: evidence, proposal and confirmation revision]
    C --> F[Deterministic firewall]
    F -->|CHALLENGE| Q[Clarification or confirmation required]
    F -->|DENY| D[Execution prohibited]
    F -->|ALLOW| P[Eligibility only: trusted permit issuer]
    P --> X[Explicit Execute Demo request]
    X --> G[Gateway revalidates permit and current policy context]
    G --> B[Synthetic bank]
```

The offline demonstrations feed scripted transcripts and candidates into these
same local components. They do not obtain those candidates from a live voice
session or AMD model. External speech recognition and model behavior were not
live-verified during release preparation.

| Component | Implementation | Responsibility |
| --- | --- | --- |
| Voice behavior | `agents/voxguard.jsonc` | Nues agent configuration inherited from the existing project. |
| Browser transport/UI | `deployment/browser/server.mjs` | Existing voice view, text-review view and local HTTP routes. |
| Candidate contract | `voxguard/live/intent-tool.mjs` | `voxguard_action_candidate`; candidate fields have no authorization authority. |
| Secret protection | `voxguard/shield/index.mjs` | Redaction of covered patterns and advisory early protective signals. |
| Risk analysis | `voxguard/risk/` and `voxguard/language/` | Deterministic findings from user text; language metadata does not authorize. |
| Coordination | `voxguard/live/coordinator.mjs` | Proposal construction, local beneficiary resolution, field confirmations and policy evaluation. |
| Policy | `voxguard/firewall/policy.mjs` | Creates local policy records and returns `ALLOW`, `CHALLENGE` or `DENY`. |
| Capability lifecycle | `voxguard/live/session-store.mjs`, `voxguard/permit/` | Server-side issuance, scope, expiry and consumed-permit state. |
| Execution boundary | `voxguard/gateway/tool-gateway.mjs` | Revalidates signed permit, current proposal and risk context. |
| Demo bank | `voxguard/gateway/synthetic-bank.mjs` | In-memory synthetic transaction records; no real banking API. |

## Authority and evidence

Speech, transcripts, model arguments, model risk labels and browser fields remain
untrusted. Argument sanitization does not grant authorization. Only the local
deterministic policy creates trusted decision records; the permit issuer checks
their provenance and recomputes policy before issuing a signed capability.

Amounts use integer minor units. NGN 5,000 is `500000`. The demo beneficiaries
are fictional local records, including David Okafor and Adebayo Bello. Names
resolved against those records are not verified real banking identities.

Confirmations bind to proposal ID, revision and field fingerprints. The covered
amount/beneficiary corrections invalidate old confirmation. New material risk
can also invalidate earlier eligibility. Gateway checks cover signed scope,
policy context, expiry, modification and reuse. These are in-memory, synchronous
demo controls, not a claim of durable exactly-once financial execution.

| Result/state | Meaning |
| --- | --- |
| `CHALLENGE` | Required facts, evidence or current confirmation are unresolved. |
| `DENY` | Current policy prohibits eligibility. |
| `ALLOW` | Current policy requirements are met; nothing executes automatically. |
| Permit `READY` | A server-held demo capability exists; a separate execution request is still required. |
| Gateway `ACCEPTED` | The controlled synthetic operation ran; no real money moved. |

## AMD text-review path

```mermaid
flowchart LR
    T[Synthetic text] --> S[Secret Shield]
    S --> A[Server-only AMD Token Factory adapter]
    A --> U[Validated but untrusted intent]
    U --> F[Existing deterministic coordinator and firewall]
    A -->|Provider or validation error| E[Safe error: DENY, no execution]
    F --> P[Policy-only review: no permit issuer or bank connection]
```

The server-only smoke exercised the successful-response path with real AMD
inference: validated untrusted candidate → existing coordinator/risk analysis →
existing firewall. Automated security/error scenarios use explicit provider mocks.

The adapter is in `voxguard/amd/intent-extractor.mjs`; policy-only review state
is in `voxguard/amd/intent-service.mjs`; dispatch is in
`deployment/browser/amd-http.mjs`.

- `GET /api/amd/status` reports backend configuration and connection state.
  The verified absent-configuration result is `NOT_CONFIGURED`, meaning AMD
  inference is **NOT CONNECTED**.
- `POST /api/amd/intent` accepts acknowledged synthetic text and an optional
  review ID. It cannot authenticate, confirm, issue permits or execute. Mocked
  success cases return a challenged/denied review with untrusted intent fields.
- `POST /api/amd/demo/confirm` is a separate explicit human review control,
  tested with mocked extraction. It may show policy `ALLOW` for the reviewed
  revision but cannot mint a permit or invoke the gateway or bank.

The service imports the coordinator, not the live session store, permit issuer
or gateway. It retains risk evidence from redacted user text independently of
model risk labels. Its review IDs are not user authentication. The app and CLI
have no mock-success mode; test-only transports report `TEST_TRANSPORT` and
`realInference: false`.

The server adapter contains configuration validation, a 25-second deadline,
bounded response parsing, strict intent validation and sanitized errors. The
normal synthetic transfer passed real inference; general extraction quality and
AMD hardware performance remain unverified. The adapter accepts the exact observed
`self-dploy/DeepSeek-V4-Flash` response ID for the documented `DeepSeek-V4-Flash`
catalog model; arbitrary response-model mismatches still fail closed.

## Browser modes and external effects

`npm run start:amd` selects text-only mode in the existing server. It binds
loopback, loads only AMD settings from the private root `.env` through a server-only
bootstrap, skips AssemblyAI initialization, and
disables voice/session/execution endpoints. New AMD routes enforce local-host
and origin checks, JSON input, size limits and a POST rate limit. These local
controls do not constitute a public authenticated service.

Normal `npm start`, the current `.claude/launch.json` configuration, and
`render.yaml` retain the starter behavior. Missing stored agent IDs can trigger
AssemblyAI creation/update on normal startup. `publish.mjs` and telephony setup
also perform external writes. They are outside the verified offline release
demonstration and have not been run for this documentation pass.

## Known limitations

- The existing voice coordinator's confirmation matcher accepts affirmative
  words inside negated statements if upstream extraction incorrectly labels
  the turn as confirmation. The read-only audit reproduced policy `ALLOW` and
  a `READY` permit for such misclassification, stopping before execution. This
  gap remains unchanged; do not claim production-safe natural-language consent.
  AMD model output cannot express confirmation in the new extraction contract.
- Deterministic fixtures cover bounded patterns. Passing injection and redaction
  tests is not proof of exhaustive attack resistance or complete secret removal.
- No real customer authentication, bank identity verification, account ownership
  verification, real transfer settlement or production fraud certification is
  demonstrated. The threat model concerns synthetic demo execution.
- Replay and audit state are in memory. Persistence, restart durability, distributed
  concurrency and failure recovery for real financial execution are not established.
- English fixtures and seeded Nigerian Pidgin behavior do not establish complete
  language coverage. Yoruba, Hausa and Igbo fixtures require native review.
- Browser checks exercised the actual local missing-configuration failure and
  explicitly mocked UI success cases. They did not establish current live voice,
  telephony operation. The separate live smoke establishes one successful AMD
  request; local timing fixtures are not AMD/GPU benchmarks.

See [verification](VERIFICATION.md), [demo instructions](DEMO.md) and the
[public-release checklist](PUBLIC_RELEASE_CHECKLIST.md).
