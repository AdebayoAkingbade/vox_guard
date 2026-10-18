#!/usr/bin/env node
// Server-only bootstrap: no agent configuration, publishing or voice startup.
import { loadAmdEnvironment } from '../voxguard/amd/environment.mjs'

try {
  const amd = loadAmdEnvironment()
  for (const [key, value] of Object.entries(amd)) if (value !== undefined) process.env[key] = value
  process.env.AMD_DEMO_ONLY = '1'
  await import('../deployment/browser/server.mjs')
} catch {
  console.error('AMD text server could not start. Check server configuration and local port availability.')
  process.exitCode = 1
}
