import assert from 'node:assert/strict'
import test from 'node:test'
import { createAmdIntentExtractor } from './intent-extractor.mjs'
import { loadAmdEnvironment, AMD_SHARED_BASE_URL, AMD_EXAMPLE_MODEL } from './environment.mjs'
import { runAmdSmoke, AMD_SMOKE_TEXT } from '../demo/amd-smoke.mjs'

const env = { RADEON_API_KEY: 'synthetic-test-key-not-real', AMD_BASE_URL: AMD_SHARED_BASE_URL, AMD_MODEL: AMD_EXAMPLE_MODEL }
const normal = { intentType: 'TRANSFER_REQUEST', amountMinor: 500000, currency: 'NGN', beneficiaryAlias: 'David', riskSignals: [], uncertain: false }

test('AMD loader selects only AMD settings and preserves process precedence without writing', () => {
  const input = { AMD_MODEL: 'process-model' }
  const result = loadAmdEnvironment({ env: input, readText: () => [
    'ASSEMBLYAI_API_KEY=unrelated-synthetic-value', 'export RADEON_API_KEY="synthetic-fixture" # comment',
    'AMD_MODEL=file-model', 'AMD_BASE_URL=https://developer.amd.com.cn/radeon/api/v1',
  ].join('\n') })
  assert.deepEqual(input, { AMD_MODEL: 'process-model' })
  assert.deepEqual(result, { RADEON_API_KEY: 'synthetic-fixture', AMD_MODEL: 'process-model', AMD_BASE_URL: AMD_SHARED_BASE_URL })
  assert.equal('ASSEMBLYAI_API_KEY' in result, false)
})

test('AMD loader uses documented public defaults and never creates a credential', () => {
  const result = loadAmdEnvironment({ env: {}, readText: () => '' })
  assert.equal(result.RADEON_API_KEY, undefined)
  assert.equal(result.AMD_MODEL, 'DeepSeek-V4-Flash')
  assert.equal(result.AMD_BASE_URL, AMD_SHARED_BASE_URL)
})

test('AMD_SKIP_ENV disables all file loading for credential-free demonstrations', () => {
  const result = loadAmdEnvironment({ env: { AMD_SKIP_ENV: '1' }, readText: () => { throw new Error('must not read') } })
  assert.equal(result.RADEON_API_KEY, undefined)
})

test('loader reports safe errors without exposing file contents', () => {
  assert.throws(() => loadAmdEnvironment({ env: {}, readText: () => { throw new Error('synthetic sensitive error') } }), /Could not load server AMD configuration/)
})

test('smoke performs one catalog GET and one synthetic completion through the trusted firewall', async () => {
  const requests = []
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async (url, init) => {
    requests.push({ url, init })
    return init.method === 'GET' ? Response.json({ data: [{ id: AMD_EXAMPLE_MODEL }] })
      : Response.json({ model: AMD_EXAMPLE_MODEL, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(normal) } }] })
  } })
  const result = await runAmdSmoke(extractor)
  assert.equal(requests.length, 2)
  assert.equal(requests[0].url, AMD_SHARED_BASE_URL + '/models')
  assert.equal(requests[0].init.redirect, 'error')
  assert.equal(JSON.parse(requests[1].init.body).messages[1].content, AMD_SMOKE_TEXT)
  assert.equal(result.security.decision, 'CHALLENGE')
  assert.equal(result.security.permitIssued, false)
  assert.equal(result.security.executionInvoked, false)
  assert.equal(result.security.authenticated, false)
  assert.equal(result.security.realMoneyMoved, false)
  assert.equal(result.untrusted, true)
  assert.equal(result.completionRequests, 1)
  assert.equal(result.status.connection, 'TEST_TRANSPORT')
  assert.equal(result.inference.realInference, false)
  assert.equal(JSON.stringify(result).includes(env.RADEON_API_KEY), false)
})

test('catalog success alone never claims successful inference', async () => {
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async () => Response.json({ data: [{ id: AMD_EXAMPLE_MODEL }] }) })
  assert.deepEqual(await extractor.models(), [AMD_EXAMPLE_MODEL])
  assert.equal(extractor.status().connection, 'CONFIGURED_UNVERIFIED')
  assert.equal(extractor.status().realInference, false)
})

test('missing catalog model prevents inference without silently substituting a model', async () => {
  let calls = 0
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async () => { calls++; return Response.json({ data: [{ id: 'other-fixture' }] }) } })
  await assert.rejects(runAmdSmoke(extractor), { code: 'AMD_MODEL_UNAVAILABLE' })
  assert.equal(calls, 1)
})

test('catalog rejects malformed or credential-shaped identifiers and hides provider errors', async () => {
  for (const payload of [{ data: [] }, { data: [{ id: '<script>' }] }, { data: [null] }, { data: [{ id: 12 }] }]) {
    const extractor = createAmdIntentExtractor({ env, fetchImpl: async () => Response.json(payload) })
    await assert.rejects(extractor.models(), { code: 'AMD_INVALID_RESPONSE' })
  }
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async () => new Response('synthetic sensitive upstream', { status: 401 }) })
  await assert.rejects(extractor.models(), error => error.code === 'AMD_AUTH_FAILED' && !error.message.includes('sensitive'))
})

test('smoke rejects an incorrect financial proposal even if the model response is valid JSON', async () => {
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async (url, init) => init.method === 'GET'
    ? Response.json({ data: [{ id: AMD_EXAMPLE_MODEL }] })
    : Response.json({ model: AMD_EXAMPLE_MODEL, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...normal, amountMinor: 5000 }) } }] }) })
  await assert.rejects(runAmdSmoke(extractor), { code: 'AMD_SMOKE_FAILED' })
})

test('only the observed DeepSeek backend identity mapping is accepted; schema remains strict', async () => {
  const extractor = createAmdIntentExtractor({ env, fetchImpl: async (url, init) => {
    assert.deepEqual(JSON.parse(init.body).response_format, { type: 'json_object' })
    return Response.json({ model: 'self-dploy/DeepSeek-V4-Flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(normal) } }] })
  } })
  const result = await extractor.extract(AMD_SMOKE_TEXT)
  assert.equal(result.inference.responseModel, 'self-dploy/DeepSeek-V4-Flash')
  for (const model of ['self-dploy/other-model', 'other/DeepSeek-V4-Flash', 'DeepSeek-V4-Flash-other']) {
    const invalid = createAmdIntentExtractor({ env, fetchImpl: async () => Response.json({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(normal) } }] }) })
    await assert.rejects(invalid.extract(AMD_SMOKE_TEXT), { code: 'AMD_INVALID_RESPONSE' })
  }
  const invalid = createAmdIntentExtractor({ env, fetchImpl: async () => Response.json({ model: 'self-dploy/DeepSeek-V4-Flash', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ ...normal, approved: true }) } }] }) })
  await assert.rejects(invalid.extract(AMD_SMOKE_TEXT), { code: 'AMD_INVALID_RESPONSE' })
})
