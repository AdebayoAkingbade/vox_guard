# VoxGuard Live Pipeline

Milestone 4 adds a local, ephemeral security decision pipeline between finalized
AssemblyAI user transcripts and any future money-movement gateway.

The AssemblyAI session registers a client-side function tool named
`voxguard_action_candidate`. Its arguments are treated as untrusted extraction
candidates only. The local coordinator owns all authorization state:

- finalized `transcript.user` events feed the Conversation Sentinel;
- risk findings accumulate for the current browser session;
- tool calls create or revise `TRANSFER_MONEY` proposals;
- confirmations bind only to the current challenged proposal revision;
- the existing deterministic firewall decides `ALLOW`, `CHALLENGE`, or `DENY`;
- `ALLOW` only means eligible for a future gateway, never executed.

No transfer, CRM write, bank call, or external LLM call happens in this
milestone.

Manual local smoke test:

```bash
npm test
AGENT=voxguard npm start
```

Run the browser command only when `.env` already contains the published
`AGENT_ID_VOXGUARD`; otherwise the starter's normal publish-on-missing-id path
can create or update an agent.

Then open the printed localhost URL and use a short call such as:

```text
Transfer five thousand naira to David.
Yes, continue.
```

The Security tab should show a challenged proposal first, then
`ELIGIBLE ONLY - NOT EXECUTED` after the confirmation. The spoken result should
also state that no money moved.
