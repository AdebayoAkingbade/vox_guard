# Public-release checklist

Release preparation status: **documentation prepared; public release not
approved or published**. Checkboxes describe evidence or outstanding review;
they do not authorize a push, deployment, agent publication or account change.

**AMD live smoke verified:** `DeepSeek-V4-Flash`, 2,764 ms, `CHALLENGE`, no
permit or execution. Only the normal synthetic input has live evidence.
Publication rights remain unconfirmed; no source publication is authorized.

## Verified evidence to retain

- [x] Recorded full suite: 330 passed, 0 failed, 0 skipped; original 269 tests
  retained alongside 61 AMD tests.
- [x] Recorded type checking and build validation passed within their documented
  scope; these are not a deployment or production certification.
- [x] Offline capability, firewall, permit and language demos rechecked with
  fixed synthetic inputs. No real banking systems were used.
- [x] Actual missing-configuration browser/API failure and explicitly mocked UI
  success paths are identified separately in the verification record.
- [x] Successful AMD inference is limited to the recorded normal smoke. No
  general model-quality or GPU-performance claim is made; preceding rejected
  attempts and the exact backend-identifier compatibility fix are recorded.
- [x] Existing confirmation limitation and language-review status are disclosed.
- [x] No push, deploy or AssemblyAI publication performed during this preparation.

See [verification](VERIFICATION.md) for what each result establishes.

## Release gates still requiring review

- [ ] Review the final selected diff, filenames and submission contents. Existing
  integration work is uncommitted; documentation preparation does not publish it.
- [ ] Review Git history for credentials and private information before making
  history public. No full history clearance has been performed. Ignore rules do
  not remove earlier commits or previously tracked files.
- [ ] Review tracked source/configuration and generated artifacts for secrets,
  reporting only safe locations/categories rather than secret values. Environment
  files were loaded privately only by the authorized AMD runtime, without logging
  values; no comprehensive secret/history clearance is established.
- [ ] Confirm any public environment template contains placeholders only. A tracked
  `.env.example` was reviewed and contains blank credential fields and public
  AMD defaults, without a real key.
- [ ] Establish the project license and preserve required upstream attribution
  and third-party notices. No root `LICENSE`, `COPYING` or `NOTICE` file was found
  in the tracked-file inventory; no license permission is inferred from that.
- [ ] Review development dependencies and the lockfile. No clean dependency
  vulnerability/security-audit result is claimed.
- [ ] Reproduce the documented checks in a credential-free release checkout with
  loopback permission for the HTTP integration test. Review all failures before
  making a submission.
- [ ] Review screenshots/video and narration against actual evidence. Retain
  `SEED`/`REVIEW_REQUIRED` labels and the exact scope of the live AMD evidence.
- [ ] Verify any hackathon eligibility or AMD-use claims against the organizer's
  actual requirements. Mocked tests are not evidence of use of AMD inference.
- [ ] Have the owner explicitly choose the final files and release destination.
  Pushing, publishing and deployment remain separate actions outside this work.

## Exclude from a public source archive

- Real environment files and variants/backups, including root/agent `.env` files;
  API credentials, private keys, cloud credential directories and tokens.
- Raw API request/response dumps, authorization headers, live session tokens,
  signing secrets, signed permit dumps and private debug/audit exports.
- Real customer/account information, private transcripts, microphone recordings
  and screenshots containing private data or account dashboards.
- `.git/`, `node_modules/`, local caches, coverage output, logs and recordings.
- Local IDE/agent/cloud state such as `.claude/`, `.codex/` and `.aws/` from a
  submission archive unless specifically reviewed and intentionally included.
  `.claude/launch.json` is currently tracked and launches normal `npm start`;
  it is not the offline-demo entry point.

Retain source, existing tests, clearly synthetic fixtures, `package.json`,
`package-lock.json`, build/type-check configuration and the release docs.
Do not remove tests to make a release appear successful. A public Git repository
requires review of tracked/history contents, not just archive exclusions.

## Claims and demo labeling

| Supported claim | Unsupported claim to avoid |
| --- | --- |
| Covered local cases exercise deterministic policy and a controlled synthetic gateway. | This is a production-safe bank, authenticated financial service or certified compliance system. |
| Model-supplied approval fields have no authority in the covered tests. | All prompt injection and all consent errors are prevented. |
| AMD normal smoke succeeded through existing policy: 2,764 ms, `CHALLENGE`, no execution. | All security scenarios used live AMD, all models were tested, or GPU hardware was independently attested. |
| Offline candidates are fixed synthetic fixtures. | The CLI fixtures came from live voice or AMD extraction. |
| Language seed fixtures map selected security concepts. | Complete native-validated Yoruba/Hausa/Igbo or universal multilingual support. |
| One live completion measured 2,764 ms; local timing fixtures also exist. | A latency distribution, throughput/GPU speedup or speech-performance benchmark. |

## Commands outside this release-preparation scope

Do not run publication/deployment steps automatically. `npm start` and the
existing IDE launch configuration may publish/update an AssemblyAI agent if an ID
is missing. `npm run publish`, `npm run phone`, `npm run import`, `render.yaml`
deployment and any repository push are outside the verified offline demo.

Use the [demo guide](DEMO.md) for live smoke, offline security commands and
intentional missing-configuration demonstration. Do not invent credentials, substitute a successful response into a
public demo, remove security checks or change policies to improve presentation.
