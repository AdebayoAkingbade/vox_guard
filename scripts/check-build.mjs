// There is no bundler: validate every source and the actual generated clients.
import { readdirSync, readFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { Script } from 'node:vm'
import { browserClientStateSource } from '../deployment/browser/voxguard-client-state.mjs'
import { amdClientSource } from '../deployment/browser/amd-client.mjs'

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    if (entry.name.startsWith('.') || entry.name === 'node_modules') return []
    const path = `${dir}/${entry.name}`
    return entry.isDirectory() ? sources(path) : entry.name.endsWith('.mjs') ? [path] : []
  })
}
const files = sources('.')
for (const file of files) {
  const checked = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' })
  if (checked.status !== 0) { console.error(`Syntax check failed: ${file}`); process.exit(1) }
}
const server = readFileSync(new URL('../deployment/browser/server.mjs', import.meta.url), 'utf8')
const start = server.indexOf('function clientApp() {')
const end = server.indexOf('\nconst HTML =', start)
if (start < 0 || end < 0) throw new Error('Cannot locate the existing browser client.')
new Script(browserClientStateSource() + '\n' + amdClientSource() + '\n' + server.slice(start, end))
console.log(`Build validation passed: ${files.length} ESM files and generated browser JavaScript. No compilation or emitted bundle is required.`)
