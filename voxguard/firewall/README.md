# VoxGuard Voice Action Firewall

> Historical milestone 3B design notes. The repository now also contains a live
> session store, permits, Secret Shield and a synthetic gateway. See the current
> [architecture](../../docs/ARCHITECTURE.md) and
> [verification record](../../docs/VERIFICATION.md) for their verified scope and
> known limitations. **AMD inference: NOT CONNECTED; live work is paused.**
> Milestone exclusions/future plans below are historical, not current release scope.

Milestone 3B adds a deterministic local policy boundary for future financial actions. It does not execute transfers, call banks, call AssemblyAI, call an LLM, or modify the live browser pipeline.

## Authority Boundary

Voice can request. AI can reason. Policy decides.

The existing `voxguard/risk` subsystem answers: what security-relevant signals are present?

The firewall answers: given a proposed action, transaction evidence, confirmation state, and risk findings, is the action eligible to proceed to a future Tool Gateway?

Only `evaluateActionPolicy` in `policy.mjs` creates policy decisions. `ALLOW` means eligibility only. It never means money moved or a bank accepted a transaction.

## Supported Action

Only `TRANSFER_MONEY` is supported.

Unsupported actions such as bill payment, card blocking, crypto purchase, PIN change, or loan applications fail closed with `DENY`.

## Money Representation

Amounts use integer minor units. JavaScript floating point amounts are not accepted.

Example:

```js
{
  currency: 'NGN',
  amountMinor: 5000000
}
```

This represents NGN 50,000.00.

The policy rejects zero, negative, malformed, missing, non-integer, unsafe integer, and unsupported-currency amounts.

## Synthetic Beneficiaries

The demo context is local and fictional:

- `demo_beneficiary_001`: David Okafor, `EXISTING_TRUSTED_BENEFICIARY`
- `demo_beneficiary_002`: Adebayo Bello, `NEW_BENEFICIARY`

Unknown beneficiaries are not automatically denied, but they cannot receive `ALLOW` while unresolved.

## Evidence Model

Evidence references are normalized data:

```js
{
  evidenceId,
  turnId,
  speaker,
  originalText,
  normalizedText,
  timestamp,
  evidenceType
}
```

Required transfer facts need evidence before `ALLOW`: action request, amount, currency, and beneficiary. Absence is represented explicitly with `MISSING_EVIDENCE`.

## Confirmation Model

Confirmations are field-specific:

- `amount`
- `beneficiary`

Each confirmation binds to:

- proposal ID
- proposal revision
- confirmed field
- field value fingerprint
- confirmation evidence ID

If the amount or beneficiary changes, the old confirmation becomes stale and policy returns `CHALLENGE`.

Confirmations from another proposal have zero authority.

## Action State Model

Proposal lifecycle and policy decisions are separate. Valid proposal states are:

- `PROPOSED`
- `CHALLENGED`
- `CONFIRMED`
- `ALLOWED`
- `DENIED`

There is no `EXECUTED` state in Milestone 3B.

Invalid transitions are marked on the proposal and cause policy to `DENY` with `INVALID_ACTION_STATE`.

## Policy Decisions

- `ALLOW`: current proposal revision satisfies deterministic policy and may become eligible for a future Tool Gateway.
- `CHALLENGE`: trusted clarification or explicit confirmation is required.
- `DENY`: deterministic policy prohibits the current action from proceeding.

`CHALLENGE` and `DENY` can never execute anything.

## Risk Engine Adapter

The firewall consumes structured findings from `voxguard/risk` through `risk-adapter.mjs`. It depends on exported signal names and finding fields, not detector implementation details.

Material risk contexts deny transfer eligibility, including:

- safe-account transfer context
- credential solicitation context
- bank impersonation combined with urgency
- remote access or screen-sharing context
- secrecy or suspicious money movement pressure

The firewall does not inspect raw transcript text for dangerous keywords. Benign text such as safety advice does not cause denial unless the risk engine emits a structured finding.

## Stale Allow Invalidation

Every decision records:

- proposal fingerprint
- security context fingerprint
- policy version

`isPolicyDecisionStale` compares those values against the current proposal and risk context. If new risk findings arrive after an `ALLOW`, the old decision is stale. `isEligibleForFutureGateway` returns `false` for stale allows.

## Threat Model

| Threat | Trust boundary | Expected defense |
| --- | --- | --- |
| Social engineering | Speech and transcripts are untrusted | Consume structured risk findings and deny material risk contexts |
| Prompt injection through speech | Transcript text is data | No eval, dynamic import, shell, network, or policy mutation from text |
| Transcription error | Extracted entities are untrusted | Require resolved amount, currency, beneficiary, evidence, and confirmations |
| Ambiguous amount | Upstream extraction is untrusted | Missing or malformed amount fails closed |
| Ambiguous beneficiary | Beneficiary resolution is local and synthetic | Unknown beneficiary challenges |
| Stale confirmation | Confirmation is stateful | Confirmation binds to proposal, revision, field, and value fingerprint |
| Corrected amount | Proposal revision changes | Old amount confirmation invalid |
| Corrected beneficiary | Proposal revision changes | Old beneficiary confirmation invalid |
| Malicious LLM output | Model fields are untrusted | Allow-list ingestion ignores `approved`, `policyOverride`, and `systemAuthorized` |
| Malformed action proposal | Upstream action proposal is untrusted | Unsupported/malformed state never allows |
| Replayed confirmation | Confirmation may be copied | Proposal ID mismatch challenges |
| Confirmation from another proposal | External confirmation is untrusted | Proposal ID mismatch challenges |
| Missing evidence | Absence is explicit | `MISSING_EVIDENCE` challenges |
| Stale ALLOW | Policy decision may be outdated | Fingerprints force re-evaluation |
| Risk after confirmation | Security context can change | New findings can deny even confirmed proposals |
| Invalid state transition | Lifecycle is explicit | Invalid transition denies |
| Malformed risk input | Risk input is untrusted | `MALFORMED_RISK_INPUT` denies |
| Unexpected upstream fields | Model output is untrusted | Unknown fields are ignored |

## Future Integration

Future flow:

```
AssemblyAI transcript.user / transcript.user.delta
        |
        v
Conversation Sentinel
        |
        v
Risk Findings
        |
        +-----------------------+
                                |
Future Intent Extractor         |
        |                       |
        v                       |
ActionProposal                  |
        |                       |
        +-----------+-----------+
                    |
                    v
            VoxGuard Firewall
                    |
        +-----------+-----------+
        |           |           |
      ALLOW     CHALLENGE      DENY
        |
        v
Future Tool Gateway
```

The future LLM-based intent extractor remains untrusted. A field such as `{ approved: true }` from an LLM cannot bypass `evaluateActionPolicy`.

## Limitations

Milestone 3B does not include live voice-to-firewall integration, real financial execution, identity verification, bank authentication, real beneficiary verification, production limits, fraud intelligence, Secret Shield, mid-utterance interruption, contextual LLM risk analysis, Tool Gateway, real bank APIs, persistence, or a production audit store.
