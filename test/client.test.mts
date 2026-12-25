import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import { JSDOM } from 'jsdom'
import type { ComponentType } from 'react'

const require = createRequire(import.meta.url)
const React = require('react') as typeof import('react')
const ReactDOMClient = require('react-dom/client') as typeof import('react-dom/client')
const JsxRuntime = require('react/jsx-runtime') as typeof import('react/jsx-runtime')

const root = new URL('../', import.meta.url)

function createPrimitivesStub() {
  const Icon = () => React.createElement('svg', { 'data-icon': true })
  return {
    Button: ({ children, onClick, disabled, ...rest }: Record<string, unknown>) =>
      React.createElement('button', { type: 'button', onClick, disabled, ...rest }, children as React.ReactNode),
    Input: React.forwardRef<HTMLInputElement, Record<string, unknown>>((props, ref) =>
      React.createElement('input', { ref, ...props })),
    FileTypeIcon: () => React.createElement('span', { 'data-file-icon': true }),
    IconCloseOutlineRegular: Icon,
    IconFolderCloseRegular: Icon,
    IconFolderOpenRegular: Icon,
    IconRefreshOutlineRegular: Icon,
    IconSearchOutlineRegular: Icon,
    Menu: ({ anchor, open, items, onSelect }: {
      anchor: React.ReactNode
      open: boolean
      items: readonly { id: string; label: string }[]
      onSelect: (id: string) => void
    }) => React.createElement(
      React.Fragment,
      null,
      anchor,
      open ? React.createElement(
        'div',
        { role: 'menu' },
        items.map(item => React.createElement('button', {
          key: item.id,
          type: 'button',
          role: 'menuitem',
          'data-menu-id': item.id,
          onClick: () => onSelect(item.id),
        }, item.label)),
      ) : null,
    ),
    PathLabel: ({ path, className }: { path: string; className?: string }) =>
      React.createElement('span', { className }, path),
    SegmentedControl: ({ options, value, onChange, ...rest }: {
      options: readonly { value: string; label: string }[]
      value: string
      onChange: (value: string) => void
    }) => React.createElement(
      'div',
      { role: 'tablist', ...rest },
      options.map(opt => React.createElement('button', {
        key: opt.value,
        type: 'button',
        role: 'tab',
        'aria-selected': opt.value === value,
        onClick: () => onChange(opt.value),
      }, opt.label)),
    ),
    StateDot: () => React.createElement('span', { 'data-state-dot': true }),
    Switch: ({ checked, onChange, ...rest }: { checked: boolean; onChange: (v: boolean) => void }) =>
      React.createElement('button', {
        type: 'button',
        role: 'switch',
        'aria-checked': checked,
        onClick: () => onChange(!checked),
        ...rest,
      }),
    Tooltip: ({ children, label }: { children: React.ReactNode; label: string }) =>
      React.createElement('span', { 'data-tooltip': label }, children),
    classifyFileType: () => 'code',
  }
}

async function loadClientBundle() {
  const code = await readFile(new URL('client.js', root), 'utf8')
  const mem = new Map<string, string>()
  const fakeStorage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => { mem.set(k, v) },
  }
  let loaded: { id: string; factory: (req: (id: string) => unknown) => Record<string, unknown> } | undefined
  vm.runInNewContext(code, {
    window: {
      __ModuleLoader__: { load(payload: typeof loaded) { loaded = payload } },
      localStorage: fakeStorage,
    },
    globalThis,
    console,
    AbortController,
    Response,
    URL,
    URLSearchParams,
    queueMicrotask,
    setTimeout,
    clearTimeout,
  })
  assert.equal(loaded?.id, '@miorin/dsh-iceberg')
  const primitives = createPrimitivesStub()
  return loaded!.factory(id => {
    if (id === 'react') return React
    if (id === 'react/jsx-runtime') return JsxRuntime
    if (id === '@deepseek-ai/dsh-client-ui-primitives') return primitives
    throw new Error(`unexpected require: ${id}`)
  }) as {
    inject: readonly string[]
    apply: (ctx: unknown) => void
  }
}

function flush(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 20))
}

test('client bundle registers tab, files header action, settings, and disposes cleanly', async () => {
  const mod = await loadClientBundle()
  assert.deepEqual([...mod.inject], ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight'])

  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://127.0.0.1/',
  })
  const prevWindow = globalThis.window
  const prevDocument = globalThis.document
  const prevNavigator = globalThis.navigator
  const prevAct = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT
  const prevFetch = globalThis.fetch

  Object.defineProperty(globalThis, 'window', { value: dom.window, configurable: true })
  Object.defineProperty(globalThis, 'document', { value: dom.window.document, configurable: true })
  Object.defineProperty(globalThis, 'navigator', { value: dom.window.navigator, configurable: true })
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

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

  const cleanups: (() => void)[] = []
  const registeredSlots = new Map<string, { meta: Record<string, unknown>; component: ComponentType<Record<string, unknown>> }>()
  let tabDef: Record<string, unknown> | undefined
  const openedTabs: unknown[] = []
  const openedResources: unknown[] = []

  const ctx = {
    effect(fn: () => (() => void) | void) {
      const dispose = fn()
      if (typeof dispose === 'function') cleanups.push(dispose)
    },
    locale: {
      register: () => () => {},
      bind: () => (key: string, params?: Record<string, string>) => {
        if (!params) return key
        return `${key}:${JSON.stringify(params)}`
      },
    },
    sidebarRightTabs: {
      register(def: Record<string, unknown>) {
        tabDef = def
        return () => { tabDef = undefined }
      },
    },
    sidebarRight: {
      openTab(kind: string, opts?: unknown) { openedTabs.push({ kind, opts }) },
    },
    slots: {
      inject(_name: string, fn: () => () => void) { return fn() },
      register(meta: Record<string, unknown>, component: ComponentType<Record<string, unknown>>) {
        const key = `${String(meta.name)}:${String(meta.key ?? meta.id ?? '')}`
        registeredSlots.set(key, { meta, component })
        return () => { registeredSlots.delete(key) }
      },
    },
  }

  try {
    mod.apply(ctx)
    const sheet = dom.window.document.head.querySelector('style[data-dsh-iceberg-styles]')
    assert.ok(sheet)
    // One class ties with the host path label's own font size, and the host stylesheet loads later.
    assert.match(sheet.textContent ?? '', /\.dsh-iceberg-header \.dsh-iceberg-path \{[^}]*font-size: 12\.5px;/)
    assert.equal(tabDef?.kind, 'iceberg')
    assert.ok(registeredSlots.has('sidebar.right.pane.tab:dsh-iceberg'))
    assert.ok(registeredSlots.has('sidebar.right.pane.tab.title:dsh-iceberg'))
    assert.ok(registeredSlots.has('sidebar.right.tab.files.actions:dsh-iceberg'))
    assert.ok(registeredSlots.has('plugins.bundle.config:@miorin/dsh-iceberg'))

    // Render Files header action button and confirm click opens Iceberg tab.
    const container = dom.window.document.getElementById('root')!
    const rootRender = ReactDOMClient.createRoot(container)
    const FilesAction = registeredSlots.get('sidebar.right.tab.files.actions:dsh-iceberg')!.component
    await React.act(async () => {
      rootRender.render(React.createElement(FilesAction, { sessionId: 's1', absolutePath: '/repo/src' }))
    })
    const actionBtn = container.querySelector('[data-iceberg-files-action]') as HTMLButtonElement
    assert.ok(actionBtn)
    await React.act(async () => { actionBtn.click() })
    assert.deepEqual(JSON.parse(JSON.stringify(openedTabs)), [{ kind: 'iceberg', opts: { params: { path: '/repo/src' } } }])

    // Render main Iceberg panel and verify sorting, facet toggle, filter, and preview open.
    const Panel = registeredSlots.get('sidebar.right.pane.tab:dsh-iceberg')!.component
    await React.act(async () => {
      rootRender.render(React.createElement(Panel, {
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
      }))
      await flush()
    })

    // Default total excludes test (200): 300 + 120 = 420.
    assert.equal(container.querySelector('[data-iceberg-total-code]')?.getAttribute('data-iceberg-total-code'), '420')
    // Mixed order inside revealed src/: big.css (300) before sub (120).
    const orderMixed = [...container.querySelectorAll('[data-iceberg-row]')].map(el => el.getAttribute('data-iceberg-row'))
    assert.deepEqual(orderMixed, ['src', 'src/big.css', 'src/sub'])

    // Switch sort view option to dirs-first.
    await React.act(async () => {
      ;(container.querySelector('[data-iceberg-sort-toggle]') as HTMLButtonElement).click()
    })
    await React.act(async () => {
      ;(container.querySelector('[data-menu-id="code-dirs-first"]') as HTMLButtonElement).click()
    })
    const orderDirsFirst = [...container.querySelectorAll('[data-iceberg-row]')].map(el => el.getAttribute('data-iceberg-row'))
    assert.deepEqual(orderDirsFirst, ['src', 'src/sub', 'src/big.css'])

    // Toggle +Tests facet pill -> total becomes 620.
    await React.act(async () => {
      ;(container.querySelector('[data-iceberg-facet="test"]') as HTMLButtonElement).click()
    })
    assert.equal(container.querySelector('[data-iceberg-total-code]')?.getAttribute('data-iceberg-total-code'), '620')

    // Click file row -> opens native file preview address (double slash preserves POSIX root `/repo/src/big.css`).
    await React.act(async () => {
      ;(container.querySelector('[data-iceberg-row="src/big.css"]') as HTMLButtonElement).click()
    })
    assert.deepEqual(JSON.parse(JSON.stringify(openedResources)), [{
      address: 'dsh-resource://file/session/s1//repo/src/big.css',
      options: { paneId: 'p1' },
    }])

    // Unlisted nested repo hint appears and opens the shared RepositoryConfigDialog.
    assert.ok(container.querySelector('[data-iceberg-unlisted-hint]'))
    await React.act(async () => {
      ;(container.querySelector('[data-iceberg-unlisted-open]') as HTMLButtonElement).click()
      await flush()
    })
    const dialog = container.querySelector('[role="dialog"]') as HTMLFormElement
    assert.ok(dialog)
    await React.act(async () => {
      ;(dialog.querySelector('.ws-repo-scan') as HTMLButtonElement).click()
      await flush()
    })
    const dirRow = dialog.querySelector('[data-ws-repo-scan-dir="plugins"]')
    assert.ok(dirRow)
    await React.act(async () => {
      ;(dirRow.querySelector('button') as HTMLButtonElement).click()
      await flush()
    })
    const beforeSaveFetches = snapshotFetches
    await React.act(async () => {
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
    assert.equal(container.querySelector('[role="dialog"]'), null)
    assert.ok(snapshotFetches > beforeSaveFetches, 'saving repositories.json refreshes the snapshot')
    assert.equal(container.querySelector('[data-iceberg-unlisted-hint]'), null)

    // Verify plugin detail settings (`plugins.bundle.config`): hidden in summary, interactive in page.
    const Settings = registeredSlots.get('plugins.bundle.config:@miorin/dsh-iceberg')!.component
    await React.act(async () => {
      rootRender.render(React.createElement(Settings, { view: 'summary' }))
    })
    assert.equal(container.querySelector('[data-iceberg-settings]'), null)

    await React.act(async () => {
      rootRender.render(React.createElement(Settings, { view: 'page' }))
    })
    assert.ok(container.querySelector('[data-iceberg-settings]'))
    const tabs = [...container.querySelectorAll('[role="tab"]')] as HTMLButtonElement[]
    assert.equal(tabs.length, 3)
    await React.act(async () => { tabs[1].click() })
    assert.equal(tabs[1].getAttribute('aria-selected'), 'true')
    const switches = [...container.querySelectorAll('[role="switch"]')] as HTMLButtonElement[]
    assert.equal(switches.length, 4)
    const beforeTests = switches[0].getAttribute('aria-checked')
    await React.act(async () => { switches[0].click() })
    assert.notEqual(switches[0].getAttribute('aria-checked'), beforeTests)

    await React.act(async () => { rootRender.unmount() })

    // Verify full teardown removes all registrations and injected stylesheet.
    while (cleanups.length > 0) cleanups.pop()!()
    assert.equal(dom.window.document.head.querySelector('style[data-dsh-iceberg-styles]'), null)
    assert.equal(tabDef, undefined)
    assert.equal(registeredSlots.size, 0)
  } finally {
    Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true })
    Object.defineProperty(globalThis, 'document', { value: prevDocument, configurable: true })
    Object.defineProperty(globalThis, 'navigator', { value: prevNavigator, configurable: true })
    ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = prevAct
    globalThis.fetch = prevFetch
    dom.window.close()
  }
})
