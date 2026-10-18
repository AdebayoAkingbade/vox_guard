# VoxGuard Risk Engine

> Historical milestone 3 design notes. Later code connects this risk engine to
> the coordinator, permits and synthetic gateway. Use the current
> [architecture](../../docs/ARCHITECTURE.md) and
> [verification record](../../docs/VERIFICATION.md) for release claims.
> **AMD inference: NOT CONNECTED; live work is paused.** The future-tense scope
> descriptions below apply to the original milestone, not the full repository.

Milestone 3 adds a deterministic Conversation Sentinel and Risk Engine for VoxGuard AI. It does not change the live AssemblyAI voice pipeline and does not publish agents or start sessions.

## Architecture

```
AssemblyAI transcript events
        |
        v
Conversation Sentinel
        |
        v
Deterministic Risk Engine
        |
        v
Structured Risk Signals
        |
        v
Conversation Assessment
```

The engine accepts normalized conversation turns and returns evidence-bound findings. It does not call AssemblyAI, an LLM, a database, a bank API, or the network.

## ConversationTurn

Each turn preserves:

- `turnId`: upstream ID when available, otherwise a deterministic internal ID such as `turn-000001`
- `turnIdSource`: `UPSTREAM` or `INTERNAL`
- `speaker`
- `originalText`
- `normalizedText`
- `sequence`
- `timestamp`

The original text remains evidence. The normalized text exists only for matching.

## Risk Taxonomy

Initial signals:

- `BANK_IMPERSONATION`
- `OTP_SOLICITATION`
- `PIN_SOLICITATION`
- `PASSWORD_SOLICITATION`
- `CVV_SOLICITATION`
- `URGENCY_PRESSURE`
- `ACCOUNT_SUSPENSION_THREAT`
- `SAFE_ACCOUNT_TRANSFER`
- `REMOTE_ACCESS_REQUEST`
- `SCREEN_SHARING_REQUEST`
- `SECRECY_PRESSURE`
- `SUSPICIOUS_MONEY_MOVEMENT`

Severity values are `LOW`, `MEDIUM`, `HIGH`, and `CRITICAL`.

Confidence values are `LOW`, `MEDIUM`, and `HIGH`.

The engine does not produce `fraud`, `isScammer`, or `confirmedFraud` fields.

## Aggregation Rules

Rules are explicit, not numeric scoring:

- Direct credential or secret solicitation is `CRITICAL` and recommends `IMMEDIATE_PROTECTIVE_WARNING`.
- Safe-account transfer is `CRITICAL`.
- Suspicious money movement combined with pressure is `CRITICAL`.
- Remote access or screen sharing combined with pressure is `CRITICAL`.
- Account suspension threats, remote access, screen sharing, secrecy pressure, or suspicious money movement alone are `HIGH`.
- Multiple pressure signals escalate to `HIGH`.
- No deterministic signal remains `LOW` with `CONTINUE_MONITORING`.

Assessments describe risk signals and protective recommendations. They do not confirm fraud.

## False-Positive Defenses

The detectors prefer precision over coverage. They require active request or instruction context for secret and money-movement signals. They also guard common benign contexts, including:

- self-entry into a bank app or website
- educational articles or training
- safety advice such as "never share your PIN"
- policy statements such as "employees will never request your password"

Ambiguous paraphrases should be handled later by a bounded contextual layer, not by widening these deterministic rules into a generic keyword blacklist.

## Finalized-Turn Integration Plan

Current starter behavior:

```
AssemblyAI transcript.user
        |
        v
assemblyAiUserTranscriptToTurn(event)
        |
        v
ConversationTurn
        |
        v
ConversationSentinel.ingestAssemblyAiFinalTranscript(event)
        |
        v
Risk Engine
```

AssemblyAI's current event reference documents `transcript.user` as the final transcript of the user's utterance with `text` and `item_id`. The adapter maps `item_id` to `turnId`, `text` to `originalText`, and `USER` to `speaker`.

This should be connected later in `deployment/browser/server.mjs` inside the existing `case 'transcript.user':` branch, after deciding what local UI or policy surface should consume the result. Milestone 3 intentionally does not modify that live path.

## Early-Signal Investigation

AssemblyAI's current event reference documents `transcript.user.delta` as partial user transcript text updating in real time. The `text` field is the full transcript so far for the same `item_id`, not an incremental chunk. Each delta supersedes the previous delta for that item.

A later early-signal path could look like:

```
AssemblyAI transcript.user.delta
        |
        v
per-item partial transcript buffer
        |
        v
carefully bounded early detector
        |
        v
candidate risk signal
        |
        v
policy-controlled intervention
```

This milestone does not implement that path. Safe early intervention needs more than running final-turn rules on every partial. Partial transcripts can change, self-corrections are common, and the phrase may be benign until enough context arrives. A future implementation should:

- maintain the latest partial by `item_id`
- only trigger early warnings for high-precision patterns such as active OTP disclosure requests
- require stability across one or more partial updates or a minimum phrase boundary
- keep evidence tied to the partial text used at the time
- separate early candidate signals from finalized evidence
- rate-limit interventions to avoid excessive false interruptions

The live test observation remains true: VoxGuard recognized OTP risk after the turn completed. Milestone 3 supplies the deterministic foundation needed before safely attempting earlier intervention.
