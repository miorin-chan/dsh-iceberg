import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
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

test('client bundle registers tab, files header action, settings, and disposes cleanly', async () => {
  const dom = installDomEnvironment({
    url: 'http://127.0.0.1/',
    html: '<!doctype html><html><body></body></html>',
    fromUrl: import.meta.url,
  })
  const prevFetch = globalThis.fetch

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
  const React = reactRef
  const mod = loaded.plugin
  const roots = loaded.createRootManager()

  assert.deepEqual([...mod.inject], ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'])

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
        backends: [],
        revision: 'rev-2',
      }), { status: 200, headers: { 'Content-Type': 'application/json' } })
    }
    if (url.pathname === '/api/iceberg.repository-config') {
      return new Response(JSON.stringify({
        scanDirectories: [],
        repositories: [],
        repositoryLimit: 50,
        backends: [],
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
      repositories: [{ path: '/repo', name: 'repo', enclosing: true, availableVcs: ['git'], sources: [{ kind: 'default' }] }],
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
    mod.apply(ctx)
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
      ownerProps: { sessionId: 's1', absolutePath: '/repo/src' },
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
        sessionId: 's1',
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
      backends: [],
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
    await roots.act(async () => { tabs[1].click() })
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true')
    const switches = [...settingsMounted.container.querySelectorAll('[role="switch"]')] as HTMLButtonElement[]
    assert.equal(switches.length, 4)
    const beforeTests = switches[0].getAttribute('aria-checked')
    await roots.act(async () => { switches[0].click() })
    assert.notEqual(switches[0].getAttribute('aria-checked'), beforeTests)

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
