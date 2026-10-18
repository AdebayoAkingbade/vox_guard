# VoxGuard Execution Permits

> This is the milestone 5 capability design. Current release evidence is local
> and synthetic; it does not establish durable/distributed financial execution.
> See [architecture and limitations](../../docs/ARCHITECTURE.md) and
> [verification](../../docs/VERIFICATION.md).
> **AMD inference: NOT CONNECTED; live work is paused.**

Milestone 5 proves that a firewall `ALLOW` is not an execution credential.
The local permit issuer creates a short-lived signed capability only after the
current deterministic firewall state is still eligible for a future gateway.
The local tool gateway validates that capability again against current trusted
proposal and risk state before invoking the synthetic bank service.

Threat model summary:

| Threat | Trust boundary | Defense |
| --- | --- | --- |
| Fake ALLOW | Caller JSON to issuer | Issuer requires a local firewall-created decision record, rejects malformed/copied decisions, and recomputes policy. |
| Copied ALLOW | Serialized decision to issuer | Copied objects lose local decision provenance; genuine records must also match current proposal/risk. |
| Stale ALLOW | Old context to issuer | Security-context fingerprint and proposal fingerprint must be fresh. |
| Fake permit | Caller JSON to gateway | HMAC signature verification. |
| Permit modification | Browser/client to gateway | HMAC covers the full permit payload. |
| Permit replay | Gateway boundary | Consumed permit ids/nonces are rejected. |
| Permit expiry | Gateway boundary | Expiry is checked with an injectable clock. |
| Amount substitution | Gateway boundary | Current amount must match signed scope. |
| Currency substitution | Gateway boundary | Current currency must match signed scope. |
| Beneficiary substitution | Gateway boundary | Current beneficiary id must match signed scope. |
| Proposal substitution | Gateway boundary | Proposal id and fingerprint must match signed scope. |
| Revision substitution | Gateway boundary | Proposal revision must match signed scope. |
| Security-context change | Gateway boundary | Current risk fingerprint must match signed scope. |
| Policy-version mismatch | Gateway boundary | Signed policy version must equal current policy version. |
| Direct synthetic-bank invocation | Tool boundary | The bank exposes no public execute method; gateway receives the internal client. |
| Browser permit minting | Browser to server | Signing secret never leaves local server code. |
| TOCTOU | Permit issue to gateway use | Gateway recomputes current policy/security state. |
| Confused deputy | Permit for one action used elsewhere | Gateway checks exact action/proposal/amount/currency/beneficiary. |
| Malicious LLM output | Tool args to issuer/gateway | Model output is never trusted as authorization. |
| Malicious tool arguments | Client JSON to issuer/gateway | Scope is normalized and checked against trusted policy state. |
