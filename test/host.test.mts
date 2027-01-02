import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import type { TestContext } from 'node:test'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes/types'
import { apply, Config, inject, normalizeConfig } from '../index.js'
import { createNodeFileSystem } from '../lib/workspace-repositories.js'
import { createIcebergRoutes, createIcebergService } from '../lib/workspace-service.js'
import type { IcebergApiResponse } from '../lib/types.js'

function tempDir(t: TestContext): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'dsh-iceberg-host-')))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

function dispatch(name: string, args: unknown, isError = false) {
  return {
    type: 'tool/ptc-dispatch',
    data: {
      rootCallId: 'run', parentCallId: 'run', subCallId: `run:${name}`, name,
      arguments: args, isError, content: [],
    },
  } as const
}

test('only view defaults are volatile, and invalid sort and facet choices are rejected', () => {
  const defaults = Config({})
  assert.equal(defaults.enabled, true)
  assert.equal(defaults.defaultSort.get(), 'code-mixed')
  assert.equal(defaults.includeTests.get(), false)
  assert.equal(defaults.includeDocs.get(), false)
  assert.equal(defaults.includeLocks.get(), false)
  assert.equal(Config({ defaultSort: 'name' }).defaultSort.get(), 'name')
  assert.equal(Config({ includeDocs: true }).includeDocs.get(), true)
  assert.throws(() => Config({ defaultSort: 'invalid' }), /defaultSort/)
  assert.throws(() => Config({ includeDocs: 1 }), /includeDocs expected boolean/)
})

test('host exports inject and skips registration when enabled is false', () => {
  assert.deepEqual([...inject], ['connection', 'sessions', 'fs'])
  assert.equal(normalizeConfig({ enabled: false }).enabled, false)
  assert.equal(normalizeConfig({}).enabled, true)

  let registered = 0
  const ctx = {
    inject: () => {},
    effect: () => () => {},
    on: () => () => {},
    get: () => undefined,
    sessions: { get: () => undefined },
    connection: { fetch: { register: () => { registered += 1; return () => {} } } },
  }
  apply(ctx as never, Config({ enabled: false }))
  assert.equal(registered, 0)
})

test('the host guards config creation and surfaces a concurrent writer as a conflict', async t => {
  const root = tempDir(t)
  const writes: unknown[] = []
  const routes = new Map<string, { fetch(request: Request): Promise<Response> }>()
  apply({
    inject: () => {},
    effect(setup) { t.after(setup()) },
    on: () => () => {},
    get: () => undefined,
    sessions: { get: () => ({ header: { cwd: root } }) },
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => { routes.delete(route.path) } } } },
    fs: {
      ...createNodeFileSystem(),
      writeText(_target, _content, options, _signal, policy) {
        writes.push({ options, policy })
        throw Object.assign(new Error('created concurrently'), { code: 'FS_ALREADY_EXISTS' })
      },
    },
  } as never)
  const path = '/api/iceberg.repository-config'
  const result = await routes.get(path)!.fetch(new Request(`http://127.0.0.1${path}`, {
    method: 'POST', body: JSON.stringify({ sessionId: 's1', revision: 'absent', scanDirectories: [], repositories: [] }),
  }))
  assert.deepEqual(writes, [{
    options: { createMode: 0o644, expected: { kind: 'createIfAbsent' } },
    policy: { mode: 'workspace-write', workspaceRoot: root, sessionId: 's1' },
  }])
  assert.equal(result.status, 409)
  assert.equal((await result.json()).error.code, 'repository-config-conflict')
})

test('Iceberg rejects obsolete backends and migrate fields while saving valid discovery rules', async t => {
  const root = tempDir(t)
  mkdirSync(join(root, '.kanon'))
  mkdirSync(join(root, '.git'))
  mkdirSync(join(root, '.jj', 'repo'), { recursive: true })
  const path = join(root, '.kanon', 'repositories.json')
  const legacy = JSON.stringify({ scanDirectories: [], repositories: [], backends: [{ path: '.', vcs: 'git' }] })
  writeFileSync(path, legacy)
  const service = createIcebergService({ sessions: { getCwd: () => ({ found: true, cwd: root }) } })
  t.after(() => service.dispose())
  const route = createIcebergRoutes(service).find(entry => entry.path === '/api/iceberg.repository-config')!
  const url = `http://127.0.0.1${route.path}?sessionId=s1`
  const invalidConfig = await (await route.fetch(new Request(url))).json()
  assert.equal(invalidConfig.error, 'repository-config-invalid')
  assert.equal(readFileSync(path, 'utf8'), legacy)

  const rules = { scanDirectories: [], repositories: [], repositoryLimit: 25 }
  writeFileSync(path, JSON.stringify(rules))
  const config = await (await route.fetch(new Request(url))).json()
  assert.equal(config.error, undefined)
  const save = (extra: object) => route.fetch(new Request(url, {
    method: 'POST',
    body: JSON.stringify({ revision: config.revision, ...rules, ...extra }),
  }))
  for (const extra of [{ backends: [] }, { migrate: true }]) {
    const refused = await save(extra)
    assert.equal(refused.status, 400)
    assert.equal((await refused.json()).error.code, 'repository-config-invalid')
    assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), rules)
  }
  const saved = await save({ repositoryLimit: 30 })
  assert.equal(saved.status, 200)
  assert.deepEqual(JSON.parse(readFileSync(path, 'utf8')), { ...rules, repositoryLimit: 30 })
})

test('service scans real workspace via @miorin/tokei-napi and applies incremental updates', async (t) => {
  const root = tempDir(t)
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, 'src', 'main.ts'), 'export const a = 1\nexport const b = 2\n')

  const service = createIcebergService({
    sessions: {
      getCwd(sessionId) {
        if (sessionId === 's-ok') return { found: true, cwd: root }
        if (sessionId === 's-empty') return { found: true, cwd: undefined }
        return { found: false }
      },
    },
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
    data: { name: 'write', callId: 'call-1', arguments: JSON.stringify({ file_path: 'src/main.ts' }) },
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

test('PTC dispatch tracks successful file edits before the turn summary and ignores reads and failures', async t => {
  const root = tempDir(t)
  const file = join(root, 'main.ts')
  writeFileSync(file, 'export const a = 1\n')
  const service = createIcebergService({ sessions: { getCwd: () => ({ found: true, cwd: root }) } })
  t.after(() => service.dispose())
  const snapshot = async () => {
    const { body } = await service.snapshot('s', false)
    assert.ok(body.ok && body.status === 'ready')
    return body
  }
  const first = await snapshot()
  writeFileSync(file, 'export const a = 1\nexport const b = 2\n')
  const edit = dispatch('edit', { file_path: file, old_string: '1', new_string: '1\nexport const b = 2' })
  service.observeEvent(root, { type: 'tool/ptc-dispatch-start', data: edit.data })
  service.observeEvent(root, dispatch('read', { file_path: file }))
  service.observeEvent(root, dispatch('write', { file_path: file }, true))
  assert.deepEqual(await snapshot(), first)
  service.observeEvent(root, edit)
  const updated = await snapshot()
  assert.equal(updated.files[0].code, 2)
  assert.equal(updated.incremental, true)

  writeFileSync(join(root, 'patch.ts'), 'export const c = 3\n')
  service.observeEvent(root, dispatch('apply_patch', { input: '*** Begin Patch\n*** Add File: patch.ts\n+export const c = 3\n*** End Patch' }))
  assert.deepEqual((await snapshot()).files.map(f => f.path), ['main.ts', 'patch.ts'])
})

test('the host checks deferred workspace summaries for changes beyond known PTC edits', async t => {
  const root = tempDir(t)
  writeFileSync(join(root, 'a.ts'), 'export const a = 1\n')
  const session = { id: 's', header: { cwd: root } }
  const routes = new Map<string, { fetch(request: Request): Promise<Response> }>()
  const summaries = new Map<number, WorkspaceChangesSummary>()
  let publish: (event: unknown) => void = () => assert.fail('session listener missing')
  apply({
    inject: () => {},
    effect(setup) { t.after(setup()) },
    on(event, callback) {
      if (event === 'session/event') publish = value => callback(session, value)
      return () => {}
    },
    get: name => name === 'workspaceChanges' ? {
      summary: (id, seq) => id === session.id ? summaries.get(seq) : undefined,
    } : undefined,
    sessions: { get: () => session },
    connection: { fetch: { register(route) { routes.set(route.path, route); return () => { routes.delete(route.path) } } } },
    fs: createNodeFileSystem(),
  } as never)
  const snapshot = async () => {
    await Promise.resolve()
    const path = '/api/iceberg.snapshot'
    const response = await routes.get(path)!.fetch(new Request(`http://127.0.0.1${path}?sessionId=s`))
    const body = await response.json() as IcebergApiResponse
    assert.ok(body.ok && body.status === 'ready')
    return body
  }
  await snapshot()
  const content = 'export const a = 1\nexport const b = 2\n'
  writeFileSync(join(root, 'a.ts'), content)
  const write = dispatch('write', { file_path: 'a.ts', content })
  publish(write)
  publish({ type: 'workspace/changes', seq: 2, data: { turn: 1 } })
  // The host adds the summary only once append has published the event.
  const summary: WorkspaceChangesSummary = {
    cwd: root, turn: 1, added: 1, deleted: 0, total: 1,
    files: [{ path: 'a.ts', display: 'a.ts', added: 1, deleted: 0 }],
  }
  summaries.set(2, summary)
  const body = await snapshot()
  assert.equal(body.incremental, true)
  assert.equal(body.files[0].code, 2)

  const generated = { path: 'generated.ts', display: 'generated.ts', added: 1, deleted: 0 }
  for (const [index, extra] of [
    { ...summary, total: 2, files: [...summary.files, generated] },
    { ...summary, total: 2 },
    undefined,
  ].entries()) {
    publish(write)
    writeFileSync(join(root, generated.path), 'doWork()\n'.repeat(index + 1))
    const seq = 4 + 2 * index
    publish({ type: 'workspace/changes', seq, data: { turn: 1 } })
    if (extra) summaries.set(seq, extra)
    assert.equal((await snapshot()).files.find(f => f.path === generated.path)?.code, index + 1)
  }
})

test('service returns 503 native-unavailable when native scanner reports unavailable', async () => {
  const service = createIcebergService({
    scanner: {
      isAvailable: () => false,
      scanDirectory: async () => { throw new Error('should not run') },
      parseFiles: async () => { throw new Error('should not run') },
    },
    sessions: { getCwd: () => ({ found: true, cwd: '/tmp' }) },
  })
  const res = await service.snapshot('s1', false)
  assert.equal(res.status, 503)
  assert.deepEqual(res.body, {
    ok: false,
    error: 'native-unavailable',
    detail: 'Native @miorin/tokei-napi binary is missing for this platform.',
  })
})

test('service scans recursive depth-1 and configured nested Git/JJ repos, skips worktrees, and manages .kanon/repositories.json', async (t) => {
  const root = tempDir(t)
  mkdirSync(join(root, '.git'), { recursive: true })
  mkdirSync(join(root, 'src'), { recursive: true })
  writeFileSync(join(root, '.gitignore'), 'direct-sub/\nplugins/\narchive/\nworktrees/\n')
  writeFileSync(join(root, 'src', 'root.ts'), 'export const r = 1\n')

  // Depth-1 gitignored repo + recursive depth-1 nested JJ repo inside it.
  const directSub = join(root, 'direct-sub')
  mkdirSync(join(directSub, '.git'), { recursive: true })
  writeFileSync(join(directSub, '.gitignore'), 'generated.ts\n')
  writeFileSync(join(directSub, 'index.ts'), 'export const d = 1\nexport const d2 = 2\n')
  writeFileSync(join(directSub, 'generated.ts'), 'export const skip = 0\n')
  const nestedJj = join(directSub, 'nested-jj')
  mkdirSync(join(nestedJj, '.jj', 'repo'), { recursive: true })
  writeFileSync(join(nestedJj, 'mod.ts'), 'export const j = 1\n')

  // Depth-2 unconfigured container `plugins/` with Git and JJ repos.
  const pA = join(root, 'plugins', 'alpha')
  const pB = join(root, 'plugins', 'beta')
  mkdirSync(join(pA, '.git'), { recursive: true })
  writeFileSync(join(pA, '.gitignore'), 'dist.js\n')
  writeFileSync(join(pA, 'a.ts'), 'export const a = 1\n')
  writeFileSync(join(pA, 'dist.js'), 'export const built = 9\n')
  mkdirSync(join(pB, '.jj', 'repo'), { recursive: true })
  writeFileSync(join(pB, 'b.ts'), 'export const b = 1\n')

  // Depth-3 archived repo (must stay excluded and must NOT trigger depth-2 hint).
  mkdirSync(join(root, 'archive', 'old', 'retired', '.git'), { recursive: true })
  writeFileSync(join(root, 'archive', 'old', 'retired', 'old.ts'), 'export const old = 1\n')

  // Linked Git worktree of root (must NEVER be double-counted).
  const wtAdmin = join(root, '.git', 'worktrees', 'wt-1')
  const wtDir = join(root, 'worktrees', 'wt-1')
  mkdirSync(wtAdmin, { recursive: true })
  mkdirSync(wtDir, { recursive: true })
  writeFileSync(join(wtAdmin, 'commondir'), '../..\n')
  writeFileSync(join(wtAdmin, 'gitdir'), `${join(wtDir, '.git')}\n`)
  writeFileSync(join(wtDir, '.git'), `gitdir: ${wtAdmin}\n`)
  writeFileSync(join(wtDir, 'dup.ts'), 'export const dup = 1\n')

  const service = createIcebergService({
    sessions: { getCwd: id => (id === 's1' ? { found: true, cwd: root } : { found: false }) },
  })
  t.after(() => service.dispose())
  const routes = createIcebergRoutes(service)
  const routeOf = (path: string) => routes.find(r => r.path === path)!

  // Before configuring repositories.json: root + recursive depth-1 (direct-sub & direct-sub/nested-jj),
  // excluding direct-sub/generated.ts, worktrees/wt-1, archive, and unconfigured plugins/*.
  const snap1 = (await (await routeOf('/api/iceberg.snapshot').fetch(
    new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s1'),
  )).json()) as Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
  assert.deepEqual(
    snap1.files.map(f => f.path),
    ['direct-sub/index.ts', 'direct-sub/nested-jj/mod.ts', 'src/root.ts'],
  )
  assert.deepEqual(snap1.unlistedHint, ['plugins'])
  assert.equal(snap1.nestedRepoCount, 2)

  // Manual deep scan groups plugins/ as a scan directory suggestion.
  const scanRes = await routeOf('/api/iceberg.repository-scan').fetch(
    new Request('http://127.0.0.1/api/iceberg.repository-scan?sessionId=s1'),
  )
  assert.equal(scanRes.status, 200)
  const scanBody = (await scanRes.json()) as {
    roots: Array<{ path: string; vcs: string }>
    directories: Array<{ path: string; count: number }>
  }
  assert.ok(scanBody.directories.some(d => d.path === 'plugins' && d.count === 2))
  assert.ok(!scanBody.roots.some(r => r.path.startsWith('worktrees/')))

  // Cross-site POST rejected with 403.
  const cfgRes = await routeOf('/api/iceberg.repository-config').fetch(
    new Request('http://127.0.0.1/api/iceberg.repository-config?sessionId=s1'),
  )
  const cfg = (await cfgRes.json()) as { revision: string }
  const csrfRes = await routeOf('/api/iceberg.repository-config').fetch(
    new Request('http://127.0.0.1/api/iceberg.repository-config', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site' },
      body: JSON.stringify({ sessionId: 's1', revision: cfg.revision, scanDirectories: ['plugins'], repositories: [] }),
    }),
  )
  assert.equal(csrfRes.status, 403)

  // Save scanDirectories: ['plugins'] -> invalidates snapshot cache.
  const saveRes = await routeOf('/api/iceberg.repository-config').fetch(
    new Request('http://127.0.0.1/api/iceberg.repository-config', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId: 's1', revision: cfg.revision, scanDirectories: ['plugins'], repositories: [] }),
    }),
  )
  assert.equal(saveRes.status, 200)

  const snap2 = (await (await routeOf('/api/iceberg.snapshot').fetch(
    new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s1'),
  )).json()) as Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
  assert.deepEqual(
    snap2.files.map(f => f.path),
    ['direct-sub/index.ts', 'direct-sub/nested-jj/mod.ts', 'plugins/alpha/a.ts', 'plugins/beta/b.ts', 'src/root.ts'],
  )
  assert.deepEqual(snap2.unlistedHint, [])
  assert.equal(snap2.nestedRepoCount, 4)

  // Incremental mutation inside nested repo plugins/alpha updates cleanly.
  writeFileSync(join(pA, 'a.ts'), 'export const a = 1\nexport const a2 = 2\n')
  service.observeEvent(root, dispatch('write', { file_path: 'plugins/alpha/a.ts' }))
  const snap3 = (await (await routeOf('/api/iceberg.snapshot').fetch(
    new Request('http://127.0.0.1/api/iceberg.snapshot?sessionId=s1'),
  )).json()) as Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
  assert.equal(snap3.incremental, true)
  assert.equal(snap3.files.find(f => f.path === 'plugins/alpha/a.ts')?.code, 2)
})
