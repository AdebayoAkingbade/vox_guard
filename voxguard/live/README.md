# VoxGuard coordinator and synthetic execution

**AMD inference: NOT CONNECTED. Live AMD integration is paused.** This README
describes existing local code and verified synthetic behavior, not a current
live voice or AMD session.

`intent-tool.mjs` defines the untrusted `voxguard_action_candidate` contract.
`coordinator.mjs` combines finalized user turns, deterministic risk findings,
synthetic beneficiary resolution, proposal revisions and field confirmations.
Only the existing deterministic firewall decides `ALLOW`, `CHALLENGE` or `DENY`.

`session-store.mjs` now also composes the permit issuer/validator, audit records,
controlled gateway and synthetic bank. The original milestone 4 eligibility-only
scope has been superseded by this synthetic execution path:

- Finalized user turns feed the sentinel; partial speech and interruption events
  are not authorization evidence.
- Candidate transfers and corrections are untrusted inputs to local policy.
- Covered corrections and new material risk invalidate prior eligibility.
- Policy `ALLOW` may create a server-held ready permit, but never auto-executes.
- Explicit Execute Demo invokes the gateway, which rechecks current scope,
  signature, expiry and replay state before a synthetic operation.
- No real bank or customer system is integrated. Permit/audit state is in memory.

## Verified local demonstration

```sh
npm run demo:live-capability
```

This uses scripted synthetic transcripts/candidates and prints six asserted
security scenarios. It does not use a microphone or contact AssemblyAI/AMD.
See [demo instructions](../../docs/DEMO.md) and
[verification](../../docs/VERIFICATION.md).

The separate AMD text-review service reuses the coordinator without importing
the live session store or any permit/gateway/bank component. Mocked extraction
and a separate human control were tested; actual AMD inference is unavailable.

## Existing voice startup and limitation

The inherited browser voice mode and configuration remain unchanged. Normal
`npm start` and the current IDE launcher can publish/update an agent when a
stored agent ID is absent. They are outside the offline presentation and were
not live-verified for this release. Do not start or publish them automatically.

The current confirmation matcher can accept affirmative words inside negative
speech when an upstream model misclassifies the turn as confirmation. Audit
probes reproduced policy eligibility and a ready permit without executing.
This known limitation remains unchanged; passing tests do not establish safe
production consent. The AMD intent contract rejects model-produced confirmation.

See [architecture and trust boundaries](../../docs/ARCHITECTURE.md) for the full
scope and limitations, and the [release checklist](../../docs/PUBLIC_RELEASE_CHECKLIST.md)
for publication gates.
