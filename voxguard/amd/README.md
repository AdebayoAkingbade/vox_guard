# AMD adapter status — NOT CONNECTED

**Live AMD inference work is paused.** Radeon Cloud registration is blocked and
no valid API key is available. No successful authenticated AMD model response,
model quality, AMD GPU execution or live inference latency has been verified.

The adapter, review service, UI, CLI and 51 AMD tests are preserved. They are not
being replaced with dummy credentials, canned inference or weaker controls.
The app/CLI have no mock-success mode. Mocked test transports explicitly report
`TEST_TRANSPORT` and `realInference: false`.

## What has been verified

- Missing backend configuration produces `AMD_NOT_CONFIGURED`; the existing
  browser shows `NOT_CONFIGURED`, meaning AMD inference is **NOT CONNECTED**.
- Extraction fails with security `DENY`, no permit, no authentication and no
  execution. Confirmation remains disabled in the actual browser failure path.
- Explicit mocked responses exercise strict intent parsing, independent
  deterministic risk/policy evaluation and the separate human review control.
- Mocked failures cover authentication errors, rate limits, invalid output,
  network failure and a deadline over response headers/body.
- The existing application starts in text-only loopback mode without reading
  environment files or initializing/publishing an AssemblyAI agent.

See the [verification record](../../docs/VERIFICATION.md) for exact test results
and the distinction between observed local behavior and unverified live inference.

## Preserved implementation

| File | Implemented responsibility; live provider use remains unverified |
| --- | --- |
| `intent-extractor.mjs` | Server-side request construction, Secret Shield redaction, documented shared-host validation, 25-second deadline, bounded parsing, strict intent schema and safe errors. |
| `intent-service.mjs` | Existing coordinator/firewall reused for policy-only reviews; current revision and risk history retained. No permit, gateway or bank dependency. |
| `amd-integration.test.mjs` | 51 local tests using explicit provider mocks and local HTTP checks. |
| `../../deployment/browser/amd-http.mjs` | Status, extraction and separate human confirmation dispatch. No execution operation. |
| `../../deployment/browser/amd-client.mjs` | Existing-page text UI and safe status/results display. |
| `../demo/amd-demo.mjs` | Preserved real-provider CLI. Its observed run failed with `AMD_NOT_CONFIGURED`; live use is paused. |

The adapter requires server process variables `RADEON_API_KEY`, `AMD_BASE_URL`
and `AMD_MODEL`. No defaults invent a key or model. Its currently accepted shared
base URL is `https://developer.amd.com.cn/radeon/api/v1`, following the linked
[AMD contest guide](https://github.com/AMD-DEV-CONTEST/Radeon-hackathon-2026-07/blob/main/Radeon-Cloud-User%20Guide/README.md).
This records the code's configuration contract, not verified authenticated
interoperability. No registration or live activation is requested in this work.

## API evidence and limits

- `GET /api/amd/status`: actual absent-configuration state is `NOT_CONFIGURED`.
  Configured-but-unverified status would not prove connectivity.
- `POST /api/amd/intent`: accepts acknowledged synthetic text and optional
  `reviewId`. Returns the verified safe configuration failure today. Success
  cases are tested only with explicit mocks. The endpoint cannot authenticate,
  confirm, issue permits or execute.
- `POST /api/amd/demo/confirm`: separate explicit human control, exercised with
  mocked extraction. Policy `ALLOW` here still has no permit or banking path.

Candidate fields are `intentType`, `amountMinor`, `currency`,
`beneficiaryAlias`, `riskSignals` and `uncertain`; all are untrusted. The schema
cannot express model confirmation or arbitrary approval fields. Deterministic
risk evidence comes independently from redacted user text, not model risk labels.

## Demonstrate only the verified unavailable state

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL npm run start:amd
```

Open the printed localhost URL and state **AMD inference: NOT CONNECTED**.
Click Extract with AMD to show the safe error and disabled confirmation. Do not
claim successful extraction from this view. Use the existing offline capability,
firewall and permit demos for the security presentation; they require no AMD key.

```sh
npm run demo:live-capability
npm run demo:firewall
npm run demo:permit
```

Detailed steps and expected results are in the [demo guide](../../docs/DEMO.md).
The [architecture](../../docs/ARCHITECTURE.md) documents the trust boundaries
and limitations. Review the [public-release checklist](../../docs/PUBLIC_RELEASE_CHECKLIST.md)
before selecting any files or screenshots for publication.
