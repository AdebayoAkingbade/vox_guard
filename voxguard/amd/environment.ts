// @ts-check
// Server only. Public defaults are from the official Token Factory example:
// https://amd-aim.github.io/radeon-cloud-docs/guides/model-apis/
import { readFileSync } from 'node:fs'

export const AMD_SHARED_BASE_URL = 'https://developer.amd.com.cn/radeon/api/v1'
export const AMD_EXAMPLE_MODEL = 'DeepSeek-V4-Flash'
const KEYS = ['RADEON_API_KEY', 'AMD_BASE_URL', 'AMD_MODEL']

/** Load only AMD settings; never interpolate, write or log environment values.
 * Process settings take precedence. AMD_SKIP_ENV=1 disables file loading.
 * @param {{env?: Record<string, string|undefined>, readText?: () => string}} [options]
 * @returns {import('./intent-extractor.ts').AmdEnvironment}
 */
export function loadAmdEnvironment({
  env = process.env,
  readText = () => readFileSync(new URL('../../.env', import.meta.url), 'utf8'),
}: { env?: Record<string, string | undefined>; readText?: () => string } = {}) {
  const selected: Record<string, string | undefined> = {}
  for (const key of KEYS) if (env[key] !== undefined) selected[key] = env[key]
  if (env.AMD_SKIP_ENV !== '1') {
    let text = ''
    try { text = readText() } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'ENOENT') throw new Error('Could not load server AMD configuration.')
    }
    for (const line of text.split(/\r?\n/)) {
      const match = line.match(/^\s*(?:export\s+)?(RADEON_API_KEY|AMD_BASE_URL|AMD_MODEL)\s*=\s*(.*?)\s*$/)
      if (!match || selected[match[1]] !== undefined) continue
      const raw = match[2]
      const quoted = raw.match(/^(["'])(.*?)\1\s*(?:#.*)?$/)
      selected[match[1]] = quoted ? quoted[2] : raw.replace(/\s+#.*$/, '').trim()
    }
  }
  return {
    RADEON_API_KEY: selected.RADEON_API_KEY,
    AMD_BASE_URL: selected.AMD_BASE_URL ?? AMD_SHARED_BASE_URL,
    AMD_MODEL: selected.AMD_MODEL ?? AMD_EXAMPLE_MODEL,
  }
}
