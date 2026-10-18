# Browser application

**AMD Token Factory live smoke verified:** `DeepSeek-V4-Flash`, 2,764 ms,
`CHALLENGE`, no permit or execution. See [live evidence](../../docs/AMD_LIVE_VERIFICATION.md).
Start with `npm run start:amd`; the server loads only AMD settings from the private
root `.env`. Its status is `CONFIGURED_UNVERIFIED` until its own first valid response.

## Verified local text-only failure demonstration

Use the same browser application without initializing an AssemblyAI agent:

```sh
env -u RADEON_API_KEY -u AMD_BASE_URL -u AMD_MODEL AMD_SKIP_ENV=1 npm run start:amd
```

Open the printed localhost URL. The UI shows `NOT_CONFIGURED`; describe this as
**AMD inference: NOT CONNECTED**. Extracting the supplied synthetic text returns
`AMD_NOT_CONFIGURED` and `DENY`, keeps confirmation disabled and issues no permit
or banking call. No provider request is made with configuration absent.

Text-only mode binds loopback and disables voice, agent-token and live
session/execution endpoints. `AMD_SKIP_ENV=1` above disables file loading.
Normal text startup loads only AMD settings and never initializes AssemblyAI.
The successful live smoke used the same intent service as the HTTP route;
automated failure/security scenarios use explicit mocks. No fake success mode exists.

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
