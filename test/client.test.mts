import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import {
  assertEightLocaleParity,
  createTestContext,
  installDomEnvironment,
  loadClientBundle,
} from '@miorin/dsh-plugin-test-kit'
import type { ReactNode } from 'react'

interface ClientBundle {
  inject: readonly string[]
  apply: (ctx: unknown) => void
}

function flush(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 20))
}

function loadBundle() {
  let reactRef: typeof import('react')
  const loaded = loadClientBundle<ClientBundle>(new URL('../client.js', import.meta.url), {
    expectedId: '@miorin/dsh-iceberg',
    primitiveOverrides: {
      Menu: ({ anchor, open, items, onSelect }: {
        anchor: ReactNode
        open: boolean
        items: readonly { id: string; label: string }[]
        onSelect: (id: string) => void
      }) => reactRef.createElement(
        reactRef.Fragment,
        null,
        anchor,
        open ? reactRef.createElement(
          'div',
          { role: 'menu' },
          items.map(item => reactRef.createElement('button', {
            key: item.id,
            type: 'button',
            role: 'menuitem',
            'data-menu-id': item.id,
            onClick: () => onSelect(item.id),
          }, item.label)),
        ) : null,
      ),
      PathLabel: ({ path, className }: { path: string; className?: string }) =>
        reactRef.createElement('span', { className }, path),
      classifyFileType: () => 'code',
    },
  })
  reactRef = loaded.react as typeof import('react')
  return loaded
}

function workspaceProps(cwd: string) {
  return {
    sessionId: 's1',
    useProjection: (key: string) => key === 'workingDirectory' ? cwd : undefined,
    useSession: (select: (state: { cwd: string }) => unknown) => select({ cwd: '/original' }),
  }
}

async function mountStats(t: TestContext, initial: Response) {
  const dom = installDomEnvironment({ fromUrl: import.meta.url })
  const prevFetch = globalThis.fetch
  const loaded = loadBundle()
  const roots = loaded.createRootManager()
  const ctx = createTestContext({
    activeLocale: 'zh',
    services: { sidebarRightTabs: { register: () => () => {} }, sidebarRight: {} },
  })
  t.after(async () => {
    await roots.unmountAllAsync()
    ctx.disposeSync()
    globalThis.fetch = prevFetch
    dom.restore()
  })
  loaded.plugin.apply(ctx)
  globalThis.fetch = async () => initial
  const entry = ctx.slots.entriesOfSlot('sidebar.right.pane.tab')[0]
  const title = ctx.slots.entriesOfSlot('sidebar.right.pane.tab.title')[0]
  const panel = (cwd: string) => loaded.react.createElement(loaded.react.Fragment, null,
    loaded.react.createElement(title.component, workspaceProps(cwd)),
    loaded.react.createElement(entry.component, {
      ...workspaceProps(cwd),
      useTabInfo: () => ({ tab: { actions: { bindCommands: () => () => {} } } }),
    }),
  )
  const mounted = await roots.mountAsync(panel('/repo'))
  const el = mounted.container
  return {
    el,
    form: ctx.configForms.get('dsh-iceberg'),
    act: roots.act,
    switchTo: (cwd: string) => roots.act(async () => { mounted.root.render(panel(cwd)) }),
    click: (action: 'refresh' | 'retry') => roots.act(async () => {
      const button = el.querySelector<HTMLButtonElement>(`[data-iceberg-${action}]`)
      assert.ok(button && !button.disabled)
      button.click()
    }),
  }
}

const scannedAt = Date.UTC(2025, 1, 14, 10, 23, 46)
function stats(root: string, code: number) {
  return Response.json({
    ok: true, status: 'ready', root, scannedAt, durationMs: 1, truncated: false, incremental: false, skippedUnrecognized: 0,
    files: [{ path: 'main.ts', language: 'TypeScript', code, comments: 0, blanks: 0, blobs: [], mtimeMs: 1, sizeBytes: 1 }],
  })
}

test('failed manual refresh keeps the last scan and time through retries, then replaces them on success', async t => {
  const { el, click, act } = await mountStats(t, stats('/repo', 42))
  const row = el.querySelector('[data-iceberg-row="main.ts"]')
  assert.ok(row)
  const time = new Date(scannedAt).toLocaleString('zh', { dateStyle: 'short', timeStyle: 'medium' })
  const checkPrevious = () => {
    assert.ok(el.querySelector('[data-iceberg-total-code="42"]'))
    assert.equal(el.querySelector('.dsh-iceberg-tab-count')?.textContent, '42')
    assert.ok(el.contains(row))
    const alert = el.querySelector('[role="alert"]')?.textContent ?? ''
    assert.match(alert, /刷新失败/)
    assert.ok(alert.includes(time))
  }
  globalThis.fetch = async () => Response.json({ ok: false, error: 'scan-failed', detail: 'busy' }, { status: 500 })
  await click('refresh')
  checkPrevious()
  globalThis.fetch = async () => new Response('{', { status: 502 })
  await click('retry')
  checkPrevious()
  globalThis.fetch = async () => Response.json({ ok: true, status: 'ready' })
  await click('retry')
  checkPrevious()
  Reflect.deleteProperty(globalThis, 'fetch')
  await click('retry')
  checkPrevious()
  const request = Promise.withResolvers<Response>()
  let method: string | undefined
  globalThis.fetch = async (_, init) => {
    method = init?.method
    return request.promise
  }
  await click('retry')
  assert.equal(method, 'POST')
  assert.ok(el.contains(row))
  assert.ok(el.querySelector('[data-iceberg-refresh]:disabled'))
  await act(async () => { request.resolve(stats('/repo', 83)) })
  assert.ok(el.querySelector('[data-iceberg-total-code="83"]'))
  assert.ok(!el.querySelector('[role="alert"]'))
})

test('switching directories within a session drops old counts and ignores a late refresh', async t => {
  const { el, click, switchTo, act } = await mountStats(t, stats('/repo', 42))
  const old = Promise.withResolvers<Response>()
  globalThis.fetch = async () => old.promise
  await click('refresh')
  globalThis.fetch = async () => { throw new Error('offline') }
  await switchTo('/other')
  assert.ok(!el.querySelector('[data-iceberg-tree]'))
  assert.ok(!el.querySelector('.dsh-iceberg-tab-count'))
  assert.match(el.querySelector('[role="alert"]')?.textContent ?? '', /offline/)
  assert.doesNotMatch(el.textContent ?? '', /刷新失败/)
  globalThis.fetch = async () => stats('/other', 71)
  await click('retry')
  await act(async () => { old.resolve(stats('/repo', 99)) })
  assert.ok(el.querySelector('[data-iceberg-total-code="71"]'))
  globalThis.fetch = async () => Response.json({ ok: true, status: 'no-workspace' })
  await click('refresh')
  assert.ok(el.querySelector('[data-iceberg-state="no-workspace"]'))
  assert.ok(!el.querySelector('[data-iceberg-tree]'))
  assert.ok(!el.querySelector('.dsh-iceberg-tab-count'))
})

const defaults = { defaultSort: 'code-mixed', includeTests: false, includeDocs: false, includeLocks: false }
const storageKey = 'dsh.iceberg.preferences.v1'

test('the first Host defaults fill untouched fields without undoing temporary view changes', async t => {
  const { el, act, form, switchTo } = await mountStats(t, stats('/repo', 42))
  const sort = () => el.querySelector('[data-sort-mode]')?.getAttribute('data-sort-mode')
  const facet = (key: string) => el.querySelector<HTMLButtonElement>(`[data-iceberg-facet="${key}"]`)!
  await act(async () => facet('test').click())
  await act(async () => el.querySelector<HTMLButtonElement>('[data-iceberg-sort-toggle]')!.click())
  await act(async () => el.querySelector<HTMLButtonElement>('[data-menu-id="code-dirs-first"]')!.click())
  const value = { ...defaults, defaultSort: 'name', includeDocs: true }
  await act(async () => form.publish({ status: 'ready', value, base: defaults, user: value, revision: 4 }))
  assert.equal(sort(), 'code-dirs-first')
  assert.equal(facet('test').getAttribute('aria-pressed'), 'true')
  assert.equal(facet('doc').getAttribute('aria-pressed'), 'true')
  await act(async () => form.replaceValue({ ...value, includeLocks: true }))
  assert.equal(facet('lock').getAttribute('aria-pressed'), 'false')
  globalThis.fetch = async () => stats('/new', 20)
  await switchTo('/new')
  assert.equal(sort(), 'name')
  assert.equal(facet('test').getAttribute('aria-pressed'), 'false')
  assert.equal(facet('lock').getAttribute('aria-pressed'), 'true')
  assert.deepEqual(form.writes, [])
})

test('migration preserves foreign, changed and invalid fields across a local Files button edit', async t => {
  const dom = installDomEnvironment({ fromUrl: import.meta.url })
  const loaded = loadBundle()
  const roots = loaded.createRootManager()
  const ctx = createTestContext({
    activeLocale: 'zh',
    services: { sidebarRightTabs: { register: () => () => {} }, sidebarRight: {} },
  })
  t.after(async () => {
    await roots.unmountAllAsync()
    ctx.disposeSync()
    ctx.assertClean()
    dom.restore()
  })
  const form = ctx.configForms.get('dsh-iceberg')
  const other = { showFilesHeaderAction: false, includeDocs: 'invalid', future: 7 }
  const old = { ...other, defaultSort: 'name', includeTests: true, includeLocks: true }
  dom.localStorage.setItem(storageKey, JSON.stringify(old))
  loaded.plugin.apply(ctx)
  const settings = ctx.slots.entriesOfSlot('plugins.bundle.config')[0]
  const { container } = await roots.mountAsync(loaded.react.createElement(settings.component, { view: 'page' }))
  const switches = container.querySelectorAll<HTMLButtonElement>('[role="switch"]')
  assert.equal(switches[0].disabled, true)
  assert.equal(switches[3].disabled, false)
  assert.equal(switches[3].getAttribute('aria-checked'), 'false')
  dom.localStorage.setItem(storageKey, JSON.stringify({ ...old, includeLocks: false }))
  await roots.act(async () => form.publish({ status: 'ready', value: defaults, base: defaults, user: {}, revision: 9 }))
  assert.deepEqual(form.writes, [{
    kind: 'mutate', expectedRevision: 9, ops: [
      { op: 'set', path: ['defaultSort'], value: 'name' },
      { op: 'set', path: ['includeTests'], value: true },
    ],
  }])
  assert.deepEqual(JSON.parse(dom.localStorage.getItem(storageKey)!), { ...other, includeLocks: false })
  await roots.act(async () => form.setWritable(false))
  assert.equal(switches[2].disabled, true)
  await roots.act(async () => switches[3].click())
  assert.deepEqual(JSON.parse(dom.localStorage.getItem(storageKey)!), { ...other, showFilesHeaderAction: true, includeLocks: false })
  assert.equal(form.writes.length, 1)
})

test('client bundle registers tab, files header action, settings, and disposes cleanly', async () => {
  const dom = installDomEnvironment({
    url: 'http://127.0.0.1/',
    html: '<!doctype html><html><body></body></html>',
    fromUrl: import.meta.url,
  })
  const prevFetch = globalThis.fetch
  const loaded = loadBundle()
  const React = loaded.react as typeof import('react')
  const mod = loaded.plugin
  const roots = loaded.createRootManager()

  assert.deepEqual([...mod.inject], ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'configForms'])

  const savedPayloads: unknown[] = []
  let snapshotFetches = 0
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input), 'http://127.0.0.1')
    if (url.pathname === '/api/iceberg.repository-config' && init?.method === 'POST') {
      savedPayloads.push(JSON.parse(String(init.body)))
      return new Response(JSON.stringify({
        scanDirectories: [{ path: 'plugins', available: true }],
        repositories: [],
        repositoryLimit: 50,
        revision: 'rev-2',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.pathname === '/api/iceberg.repository-config') {
      return new Response(JSON.stringify({
        scanDirectories: [],
        repositories: [],
        repositoryLimit: 50,
        migration: { gitPaths: ['.'] },
        revision: 'rev-1',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.pathname === '/api/iceberg.repository-scan') {
      return new Response(JSON.stringify({
        roots: [
          { path: 'plugins/a', vcs: 'git' },
          { path: 'plugins/b', vcs: 'jujutsu' },
        ],
        directories: [{ path: 'plugins', count: 2, roots: [{ path: 'plugins/a', vcs: 'git' }, { path: 'plugins/b', vcs: 'jujutsu' }] }],
        truncated: false,
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    snapshotFetches += 1
    return new Response(JSON.stringify({
      ok: true,
      status: 'ready',
      root: '/repo',
      durationMs: 4,
      truncated: false,
      skippedUnrecognized: 0,
      scannedAt: Date.now(),
      incremental: false,
      repositories: [{ path: '/repo', name: 'repo', enclosing: true, sources: [{ kind: 'default' }] }],
      repositoriesTruncation: null,
      nestedRepoCount: savedPayloads.length > 0 ? 2 : 0,
      unlistedHint: savedPayloads.length > 0 ? [] : ['plugins'],
      configRevision: savedPayloads.length > 0 ? 'rev-2' : 'rev-1',
      files: [
        { path: 'src/big.css', language: 'CSS', code: 300, comments: 5, blanks: 10, blobs: [], mtimeMs: 1, sizeBytes: 1 },
        { path: 'src/sub/app.ts', language: 'TypeScript', code: 120, comments: 2, blanks: 5, blobs: [], mtimeMs: 1, sizeBytes: 1 },
        { path: 'test/app.test.ts', language: 'TypeScript', code: 200, comments: 0, blanks: 5, blobs: [], mtimeMs: 1, sizeBytes: 1 },
      ],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } })
  }

  let tabDef: Record<string, unknown> | undefined
  const openedTabs: unknown[] = []
  const openedResources: unknown[] = []

  const ctx = createTestContext({
    services: {
      sidebarRightTabs: {
        register(def: Record<string, unknown>) {
          tabDef = def
          return () => { tabDef = undefined }
        },
      },
      sidebarRight: {
        openTab(kind: string, opts?: unknown) { openedTabs.push({ kind, opts }) },
      },
    },
  })

  try {
    const form = ctx.configForms.get('dsh-iceberg')
    form.publish({ status: 'ready', value: defaults, base: defaults, user: {}, revision: 1 })
    mod.apply(ctx)
    assertEightLocaleParity(ctx.locale.getNamespace('iceberg'))
    const sheet = dom.document.head.querySelector('style[data-dsh-iceberg-styles]')
    assert.ok(sheet)
    // One class ties with the host path label's own font size, and the host stylesheet loads later.
    assert.match(sheet.textContent ?? '', /\.dsh-iceberg-header \.dsh-iceberg-path \{[^}]*font-size: 12\.5px;/)
    assert.equal(tabDef?.kind, 'iceberg')
    const hasSlot = (name: string, expected: string) =>
      ctx.slots.entriesOfSlot(name).find(e => (e.options.key ?? e.options.id) === expected)
    assert.ok(hasSlot('sidebar.right.pane.tab', 'dsh-iceberg'))
    assert.ok(hasSlot('sidebar.right.pane.tab.title', 'dsh-iceberg'))
    const filesActionEntry = hasSlot('sidebar.right.tab.files.actions', 'dsh-iceberg')
    assert.ok(filesActionEntry)
    const settingsEntry = hasSlot('plugins.bundle.config', '@miorin/dsh-iceberg')
    assert.ok(settingsEntry)
    const panelEntry = hasSlot('sidebar.right.pane.tab', 'dsh-iceberg')!

    // Render Files header action button and confirm click opens Iceberg tab.
    const mounted = await roots.mountSlotAsync(filesActionEntry, {
      locale: ctx.locale,
      ownerProps: { ...workspaceProps('/repo'), absolutePath: '/repo/src' },
    })
    const { container } = mounted
    const actionBtn = container.querySelector('[data-iceberg-files-action]') as HTMLButtonElement
    assert.ok(actionBtn)
    await roots.act(async () => { actionBtn.click() })
    assert.deepEqual(JSON.parse(JSON.stringify(openedTabs)), [{ kind: 'iceberg', opts: { params: { path: '/repo/src' } } }])

    // Render main Iceberg panel and verify sorting, facet toggle, filter, and preview open.
    const panelMounted = await roots.mountSlotAsync(panelEntry, {
      locale: ctx.locale,
      ownerProps: {
        ...workspaceProps('/repo'),
        useTabInfo: () => ({
          panel: { id: 'p1', isFloating: false },
          tab: {
            navigation: { params: { path: '/repo/src' } },
            actions: {
              bindCommands: () => () => {},
              openResource: (address: string, options?: unknown) => {
                openedResources.push({ address, options })
                return true
              },
            },
          },
        }),
      },
    })
    await roots.act(async () => { await flush() })
    const panel = panelMounted.container

    // Default total excludes test (200): 300 + 120 = 420.
    assert.equal(panel.querySelector('[data-iceberg-total-code]')?.getAttribute('data-iceberg-total-code'), '420')
    // Mixed order inside revealed src/: big.css (300) before sub (120).
    const orderMixed = [...panel.querySelectorAll('[data-iceberg-row]')].map(el => el.getAttribute('data-iceberg-row'))
    assert.deepEqual(orderMixed, ['src', 'src/big.css', 'src/sub'])

    // Switch sort view option to dirs-first.
    await roots.act(async () => {
      ;(panel.querySelector('[data-iceberg-sort-toggle]') as HTMLButtonElement).click()
    })
    await roots.act(async () => {
      ;(panel.querySelector('[data-menu-id="code-dirs-first"]') as HTMLButtonElement).click()
    })
    const orderDirsFirst = [...panel.querySelectorAll('[data-iceberg-row]')].map(el => el.getAttribute('data-iceberg-row'))
    assert.deepEqual(orderDirsFirst, ['src', 'src/sub', 'src/big.css'])

    // Toggle +Tests facet pill -> total becomes 620.
    await roots.act(async () => {
      ;(panel.querySelector('[data-iceberg-facet="test"]') as HTMLButtonElement).click()
    })
    assert.equal(panel.querySelector('[data-iceberg-total-code]')?.getAttribute('data-iceberg-total-code'), '620')

    // Click file row -> opens native file preview address (double slash preserves POSIX root `/repo/src/big.css`).
    await roots.act(async () => {
      ;(panel.querySelector('[data-iceberg-row="src/big.css"]') as HTMLButtonElement).click()
    })
    assert.deepEqual(JSON.parse(JSON.stringify(openedResources)), [{
      address: 'dsh-resource://file/session/s1//repo/src/big.css',
      options: { paneId: 'p1' },
    }])

    // Unlisted nested repo hint appears and opens the shared RepositoryConfigDialog.
    assert.ok(panel.querySelector('[data-iceberg-unlisted-hint]'))
    await roots.act(async () => {
      ;(panel.querySelector('[data-iceberg-unlisted-open]') as HTMLButtonElement).click()
      await flush()
    })
    const dialog = panel.querySelector('[role="dialog"]') as HTMLFormElement
    assert.ok(dialog)
    assert.equal(dialog.querySelector('[data-ws-repo-fallback]'), null)
    await roots.act(async () => {
      ;(dialog.querySelector('.ws-repo-scan') as HTMLButtonElement).click()
      await flush()
    })
    const dirRow = dialog.querySelector('[data-ws-repo-scan-dir="plugins"]')
    assert.ok(dirRow)
    await roots.act(async () => {
      ;(dirRow.querySelector('button') as HTMLButtonElement).click()
      await flush()
    })
    const beforeSaveFetches = snapshotFetches
    const migrate = dialog.querySelector<HTMLInputElement>('input[data-migrate]')
    assert.ok(migrate)
    await roots.act(async () => migrate.click())
    await roots.act(async () => {
      ;(dialog.querySelector('.ws-repo-save') as HTMLButtonElement).click()
      await flush()
    })
    assert.equal(savedPayloads.length, 1)
    assert.deepEqual(savedPayloads[0], {
      sessionId: 's1',
      revision: 'rev-1',
      scanDirectories: ['plugins'],
      repositories: [],
      repositoryLimit: 50,
      migrate: true,
    })
    assert.ok(!panel.querySelector('[role="dialog"]'))
    assert.ok(snapshotFetches > beforeSaveFetches, 'saving repositories.json refreshes the snapshot')
    assert.ok(!panel.querySelector('[data-iceberg-unlisted-hint]'))

    // Verify plugin detail settings (`plugins.bundle.config`): hidden in summary, interactive in page.
    const Settings = settingsEntry.component
    const settingsMounted = await roots.mountAsync(React.createElement(Settings, { view: 'summary' }))
    assert.ok(!settingsMounted.container.querySelector('[data-iceberg-settings]'))

    settingsMounted.rerender(React.createElement(Settings, { view: 'page' }))
    assert.ok(settingsMounted.container.querySelector('[data-iceberg-settings]'))
    const tabs = [...settingsMounted.container.querySelectorAll('[role="tab"]')] as HTMLButtonElement[]
    assert.equal(tabs.length, 3)
    form.setRejectWrites(true)
    await roots.act(async () => { tabs[1].click() })
    assert.equal(tabs[0].getAttribute('aria-selected'), 'true')
    assert.ok(settingsMounted.container.querySelector('[role="alert"]'))
    form.setRejectWrites(false)
    await roots.act(async () => { tabs[1].click() })
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true')
    assert.ok(!settingsMounted.container.querySelector('[role="alert"]'))
    const switches = [...settingsMounted.container.querySelectorAll('[role="switch"]')] as HTMLButtonElement[]
    assert.equal(switches.length, 4)
    const beforeTests = switches[0].getAttribute('aria-checked')
    await roots.act(async () => { switches[0].click() })
    assert.notEqual(switches[0].getAttribute('aria-checked'), beforeTests)
    assert.deepEqual(form.getSnapshot().user, { defaultSort: 'code-dirs-first', includeTests: true })
    assert.equal(dom.localStorage.getItem(storageKey), null)

    await roots.unmountAllAsync()

    // Verify full teardown removes all registrations and injected stylesheet.
    ctx.disposeSync()
    ctx.assertClean()
    assert.ok(!dom.document.head.querySelector('style[data-dsh-iceberg-styles]'))
    assert.equal(tabDef, undefined)
  } finally {
    await roots.unmountAllAsync()
    globalThis.fetch = prevFetch
    dom.restore()
  }
})
