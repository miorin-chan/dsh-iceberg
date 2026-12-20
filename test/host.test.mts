import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import { apply, inject, normalizeConfig } from '../index.js'
import { createIcebergRoutes, createIcebergService } from '../lib/workspace-service.js'
import type { IcebergApiResponse } from '../lib/types.js'

function tempDir(t: TestContext): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-iceberg-host-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('host exports inject and skips registration when enabled is false', () => {
  assert.deepEqual([...inject], ['connection', 'sessions', 'fs'])
  assert.equal(normalizeConfig({ enabled: false }).enabled, false)
  assert.equal(normalizeConfig({}).enabled, true)

  let registered = 0
  const ctx = {
    effect: () => () => {},
    on: () => () => {},
    get: () => undefined,
    sessions: { get: () => undefined },
    connection: { fetch: { register: () => { registered += 1; return () => {} } } },
  }
  apply(ctx as never, { enabled: false })
  assert.equal(registered, 0)
})

test('service scans real workspace via @miorin/tokei-napi and applies incremental updates', async (t) => {
  const root = tempDir(t)
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'main.ts'), 'export const a = 1\nexport const b = 2\n')

  const lifetime = new AbortController()
  t.after(() => lifetime.abort())

  const service = createIcebergService({
    sessions: {
      getCwd(sessionId) {
        if (sessionId === 's-ok') return { found: true, cwd: root }
        if (sessionId === 's-empty') return { found: true, cwd: undefined }
        return { found: false }
      },
    },
    signal: lifetime.signal,
  })
  t.after(() => service.dispose())

  const routes = createIcebergRoutes(service)
  const snapRoute = routes.find(r => r.path === '/api/iceberg.snapshot')!

  // Missing and unknown session rejection invariants.
  const missingRes = await snapRoute.fetch(new Request('http://127.0.0.1/api/iceberg.snapshot'))
  assert.equal(missingRes.status, 400)
  assert.equal(((await missingRes.json()) as IcebergApiResponse).ok, false)

  const unknownRes = await snapRoute.fetch(new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=nope'))
  assert.equal(unknownRes.status, 404)

  const emptyRes = await snapRoute.fetch(new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s-empty'))
  assert.equal(emptyRes.status, 200)
  assert.deepEqual(await emptyRes.json(), { ok: true, status: 'no-workspace' })

  // Real scan through native addon.
  const firstRes = await snapRoute.fetch(new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s-ok'))
  assert.equal(firstRes.status, 200)
  const firstBody = (await firstRes.json()) as Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
  assert.equal(firstBody.files.length, 1)
  assert.equal(firstBody.files[0].code, 2)
  assert.equal(firstBody.incremental, false)

  // Incremental mutation tracked from tool/call -> tool/result.
  writeFileSync(join(root, 'src', 'main.ts'), 'export const a = 1\nexport const b = 2\nexport const c = 3\n')
  service.observeEvent(root, {
    type: 'tool/call',
    data: { name: 'write', callId: 'call-1', arguments: JSON.stringify({ path: 'src/main.ts' }) },
  })
  service.observeEvent(root, {
    type: 'tool/result',
    data: { message: { isError: false, source: { callId: 'call-1' } } },
  })

  const incRes = await snapRoute.fetch(new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s-ok'))
  const incBody = (await incRes.json()) as Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
  assert.equal(incBody.incremental, true)
  assert.equal(incBody.files[0].code, 3)
})

test('service returns 503 native-unavailable when native scanner reports unavailable', async (t) => {
  const lifetime = new AbortController()
  t.after(() => lifetime.abort())
  const service = createIcebergService({
    scanner: {
      isAvailable: () => false,
      scanDirectory: async () => { throw new Error('should not run') },
      parseFiles: async () => { throw new Error('should not run') },
    },
    sessions: { getCwd: () => ({ found: true, cwd: '/tmp' }) },
    signal: lifetime.signal,
  })
  const res = await service.snapshot('s1', false)
  assert.equal(res.status, 503)
  assert.deepEqual(res.body, {
    ok: false,
    error: 'native-unavailable',
    detail: 'Native @miorin/tokei-napi binary is missing for this platform.',
  })
})
