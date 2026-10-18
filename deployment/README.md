# Application entry points

**AMD inference: NOT CONNECTED. Live AMD integration is paused.** No valid
Radeon API key is available because registration is blocked.

| Entry point | Existing command | Release evidence |
| --- | --- | --- |
| [Browser text-only mode](browser/README.md) | `npm run start:amd` | Existing page starts without AssemblyAI initialization; absent provider configuration safely denies extraction. No real AMD success is verified. |
| Browser voice mode | `npm start` | Preserved code/configuration; current live voice service was not verified in this release preparation. |
| [Telephony](telephony/README.md) | `npm run phone` | Inherited setup utility; current live calling was not verified. It performs external writes and is outside the demo. |

The normal voice/telephony entry points resolve stored agent IDs; agent behavior
lives in `agents/`. Normal startup can publish/update an agent if an ID is
missing. The existing Render blueprint and IDE voice launcher select normal
startup, not the offline presentation. Do not run publication or deployment
steps automatically.

For verified local security behavior, use the capability/firewall/permit scripts
in the [demo guide](../docs/DEMO.md). See [architecture](../docs/ARCHITECTURE.md),
[verification](../docs/VERIFICATION.md) and the
[public-release checklist](../docs/PUBLIC_RELEASE_CHECKLIST.md).
