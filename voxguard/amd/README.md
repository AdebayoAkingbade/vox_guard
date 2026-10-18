# AMD Token Factory integration

**CONNECTED in the live smoke process on 2026-10-18 at 10:19:24 UTC.** A real
authenticated request used `DeepSeek-V4-Flash`, returned NGN `500000` minor units
to `David`, and reached the existing deterministic firewall: `CHALLENGE`.
Measured completion latency was **2,764 ms**, including response validation.
No permit, authentication, execution or money movement occurred.

## Configuration and commands

Keep `RADEON_API_KEY` in the private root `.env` or server environment. Never put
it in browser code, command arguments, screenshots or a public environment file.

```sh
npm run smoke:amd
npm run start:amd
```

`environment.mjs` loads only `RADEON_API_KEY`, `AMD_BASE_URL` and `AMD_MODEL`;
existing process settings win. It does not interpolate, write or log values, or
load agent-specific files. Public defaults come from the
[official API example](https://amd-aim.github.io/radeon-cloud-docs/guides/model-apis/):

- Base URL: `https://developer.amd.com.cn/radeon/api/v1`
- Model: `DeepSeek-V4-Flash`
- Catalog: `GET /models`; inference: `POST /chat/completions`

The smoke test checks that the requested model exists in the live catalog,
sends exactly one completion per run, and asserts financial fields and security
outcomes. It has no automatic retry or fallback. Earlier diagnostic attempts
were rejected because AMD returned the backend model ID
`self-dploy/DeepSeek-V4-Flash`. The adapter now accepts that exact observed
mapping for `DeepSeek-V4-Flash`; other mismatched IDs remain rejected. The
six-field intent schema and authorization boundary remain unchanged.

The live catalog returned 16 identifiers; see [live evidence](../../docs/AMD_LIVE_VERIFICATION.md).
Catalog availability alone never marks inference connected. A new app process
starts `CONFIGURED_UNVERIFIED` until that process receives a valid completion.
Explicit mocked test transports report `TEST_TRANSPORT` and `realInference: false`.

## Trust boundary

`intent-extractor.mjs` performs Secret Shield redaction, strict HTTPS host/path
validation, no redirects, bounded parsing, a 25-second deadline, JSON-output
requesting and strict response validation. Raw conversation/provider bodies are
not logged. Only bounded response metadata is available for compatibility errors.

`intent-service.mjs` passes validated but **untrusted** fields to the existing
coordinator and firewall. Independent risk findings come from redacted user
text, never only model labels. It does not import the permit issuer, session
store, gateway or bank.

- `GET /api/amd/status`: configuration and process-local connection status.
- `POST /api/amd/intent`: acknowledged synthetic text and optional `reviewId`;
  extracts a challenged/denied proposal, never confirms or executes.
- `POST /api/amd/demo/confirm`: separate explicit human control bound to review
  revision. Policy `ALLOW` here still cannot issue a permit or call a bank.

`npm run start:amd` uses the existing page, binds loopback, and disables voice,
agent-token and live-session/execution routes. It never publishes an AssemblyAI
agent. The existing voice integration is unchanged.

For an intentionally unconfigured demonstration that ignores the private file:

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL AMD_SKIP_ENV=1 npm run start:amd
```

## Verification limits

The full suite passes 330 tests: original 269 plus 61 AMD tests. Automated AMD
responses/failures are explicitly mocked. Only the normal synthetic extraction
has live AMD evidence; scam, correction and injection outcomes have local
deterministic/mock coverage. No live voice, real banking, GPU benchmark or
exhaustive attack-resistance claim is established.
