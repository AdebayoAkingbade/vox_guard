# Browser application

**AMD inference: NOT CONNECTED. Live AMD work is paused.** No valid API key is
available because registration is blocked. This release's primary verified demo
is the offline deterministic capability/firewall/gateway flow, not live inference.

## Verified local text-only failure demonstration

Use the same browser application without initializing an AssemblyAI agent:

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL npm run start:amd
```

Open the printed localhost URL. The UI shows `NOT_CONFIGURED`; describe this as
**AMD inference: NOT CONNECTED**. Extracting the supplied synthetic text returns
`AMD_NOT_CONFIGURED` and `DENY`, keeps confirmation disabled and issues no permit
or banking call. No provider request is made with configuration absent.

This mode binds loopback, skips environment-file loading and disables the voice,
agent-token and live session/execution endpoints. The preserved successful AMD
response path has explicit mocked tests only. No fake success mode was added.

See the [verified demo guide](../../docs/DEMO.md),
[architecture](../../docs/ARCHITECTURE.md) and
[AMD status](../../voxguard/amd/README.md).

## Existing voice mode — preserved, not live-verified for this release

Normal `npm start` retains the original server behavior. It loads environment
configuration, requires AssemblyAI credentials and can create/update an agent
when no stored ID is available. The current `voice-agent-browser` IDE launcher
and Render blueprint select that command. They are not offline-demo launchers.
Do not start, publish or deploy those paths automatically.

Code inspection identifies the following existing behavior; current external
voice/telephony operation was not verified during release preparation:

- `GET /token` mints a short-lived AssemblyAI session token on the backend.
- `GET /agent` returns a filtered stored-agent view. Tool-header values and LLM
  keys are removed; the system prompt remains visible.
- The browser transports microphone audio/transcripts and runtime tool events.
  Its side pane has Events, Security and Agent tabs.
- Local VoxGuard session routes connect the coordinator to the existing permit
  and synthetic-execution path. Explicit Execute Demo is separate from policy
  `ALLOW`. The AMD text-review state is isolated from that live session store.

This is not a public authenticated banking service. Do not expose credentialed
voice/session routes as part of the offline public demonstration.

## Files and checks

`server.mjs` contains the HTTP server, HTML/CSS and stringified voice client.
`voxguard-client-state.mjs` provides browser state/redaction helpers;
`voxguard-http.mjs` handles existing local session operations. `amd-client.mjs`
and `amd-http.mjs` provide the preserved text review and dispatch. There is no
bundler; `npm run build` validates ESM and generated browser JavaScript.

`PORT` selects a fixed local port. If it is absent, the server starts at 3000 and
tries another nearby port if occupied. Save server changes and restart before
refreshing, since this application has no hot reload.

For local test results and their scope, see the
[verification record](../../docs/VERIFICATION.md). The
[release checklist](../../docs/PUBLIC_RELEASE_CHECKLIST.md) covers source,
private-artifact exclusions and unresolved publication gates.
