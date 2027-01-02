/** Native-style right-sidebar code-volume file tree panel for `@miorin/dsh-iceberg`. */
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import {
  Button,
  FileTypeIcon,
  IconCloseOutlineRegular,
  IconFolderCloseRegular,
  IconFolderOpenRegular,
  IconRefreshOutlineRegular,
  IconSearchOutlineRegular,
  Input,
  Menu,
  PathLabel,
  SegmentedControl,
  StateDot,
  Tooltip,
  classifyFileType,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { MenuEntry } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PaneId } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import { RepositoryConfigDialog } from '@miorin/workspace-repositories/react'
import { createWorkspaceRepoTranslator } from '@miorin/workspace-repositories/react/locales'
import { activeFacetsFromPreferences } from '../lib/facets.js'
import {
  ancestorPathsOf,
  buildIcebergView,
  flattenVisibleRows,
  highlightRanges,
  type TreeNode,
} from '../lib/tree.js'
import type { FacetId, SortMode, ViewDefaults } from '../lib/types.js'
import type { SnapshotClientStore } from './client-store.js'
import { ManageReposIcon, SortBarsIcon } from './icons.js'
import { languageColor, shortLanguageName } from './language-colors.js'
import type { IcebergTranslate } from './locale.js'
import type { PreferencesStore } from './preferences.js'
import { createIcebergRepoApi } from './repo-api.js'

const MAX_LEGEND_CHIPS = 4
const WORKSPACE_REPO_PRIMITIVES = { Button, Input, SegmentedControl, StateDot, Tooltip }

export interface ContextMenuTriggerLike {
  readonly getTriggerProps?: (target: {
    readonly kind: 'file' | 'directory'
    readonly value: { readonly sessionId: string; readonly path: string }
  }) => Record<string, unknown>
}

export interface IcebergPanelProps {
  readonly sessionId: string
  readonly cwd: string | undefined
  readonly isFloating: boolean
  readonly paneId?: PaneId
  readonly revealPath?: string
  readonly bindCommands?: (commands: { readonly refresh?: () => void }) => () => void
  readonly openResource: (address: string, options?: { readonly paneId?: PaneId }) => boolean | void
  readonly contextMenu?: ContextMenuTriggerLike
  readonly snapshots: SnapshotClientStore
  readonly preferences: PreferencesStore
  readonly locale?: string
  readonly t: IcebergTranslate
}

function encodeSegment(segment: string): string {
  return encodeURIComponent(segment).replace(/%3A/gi, ':')
}

export function buildSessionFileAddress(sessionId: string, absolutePath: string): string {
  const normalized = absolutePath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  return `dsh-resource://file/session/${encodeSegment(sessionId)}/${normalized.split('/').map(encodeSegment).join('/')}`
}

export function joinWorkspacePath(root: string, relativePath: string): string {
  if (relativePath === '') return root
  const isWindows = /^(?:[a-z]:\\|\\\\)/i.test(root)
  const sep = isWindows ? '\\' : '/'
  const base = root.endsWith(sep) ? root : `${root}${sep}`
  return base + (isWindows ? relativePath.replaceAll('/', '\\') : relativePath)
}

function relativizePath(root: string, target: string): string | undefined {
  const normRoot = root.replace(/\\/g, '/').replace(/\/+$/, '')
  const normTarget = target.replace(/\\/g, '/').replace(/\/+$/, '')
  const caseless = /^[a-z]:(?:\/|$)/i.test(normRoot) || normRoot.startsWith('//')
  const cmpRoot = caseless ? normRoot.toLowerCase() : normRoot
  const cmpTarget = caseless ? normTarget.toLowerCase() : normTarget
  if (cmpTarget === cmpRoot) return ''
  if (cmpTarget.startsWith(`${cmpRoot}/`)) return normTarget.slice(normRoot.length + 1)
  return undefined
}

function HighlightedName({ name, query }: { readonly name: string; readonly query: string }): ReactNode {
  const ranges = query === '' ? [] : highlightRanges(name, query)
  if (ranges.length === 0) return name
  const parts: ReactNode[] = []
  let cursor = 0
  for (const [start, end] of ranges) {
    if (start > cursor) parts.push(name.slice(cursor, start))
    parts.push(<mark key={start} className="dsh-iceberg-match">{name.slice(start, end)}</mark>)
    cursor = end
  }
  if (cursor < name.length) parts.push(name.slice(cursor))
  return parts
}

function formatNumber(n: number): string {
  return n.toLocaleString()
}

function formatPct(value: number): string {
  const pct = value * 100
  if (pct >= 0.1) return `${pct.toFixed(1)}%`
  return pct > 0 ? '<0.1%' : '0%'
}

function sortLabelKey(mode: SortMode): 'sort.mixed' | 'sort.dirsFirst' | 'sort.name' {
  if (mode === 'code-dirs-first') return 'sort.dirsFirst'
  if (mode === 'name') return 'sort.name'
  return 'sort.mixed'
}

export function IcebergPanel(props: IcebergPanelProps): ReactNode {
  const {
    sessionId,
    cwd,
    isFloating,
    paneId,
    revealPath,
    bindCommands,
    openResource,
    contextMenu,
    snapshots,
    preferences,
    locale,
    t,
  } = props

  const subscribeSnapshot = useCallback(
    (listener: () => void) => snapshots.subscribe(sessionId, listener),
    [snapshots, sessionId],
  )
  const getSnapshot = useCallback(() => snapshots.get(sessionId, cwd), [snapshots, sessionId, cwd])
  const state = useSyncExternalStore(subscribeSnapshot, getSnapshot)

  const { profile } = preferences
  const current = useSyncExternalStore(profile.subscribe, profile.getSnapshot)
  // Capture the first accepted defaults for this panel. Early toolbar choices win field by field.
  const [initial, setInitial] = useState<ViewDefaults | undefined>(() => profile.isReady() ? current : undefined)
  if (!initial && profile.isReady()) setInitial(current)
  const [overrides, setOverrides] = useState<Partial<ViewDefaults>>({})
  const { defaultSort: sortMode, includeTests, includeDocs, includeLocks } = { ...(initial ?? current), ...overrides }
  const [sortMenuOpen, setSortMenuOpen] = useState(false)
  const [languageFilter, setLanguageFilter] = useState<string | null>(null)
  const [filterBarOpen, setFilterBarOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [currentPath, setCurrentPath] = useState<string | undefined>(undefined)
  const [openError, setOpenError] = useState<string | undefined>(undefined)
  const [manageReposOpen, setManageReposOpen] = useState(false)
  const [dismissedHintKey, setDismissedHintKey] = useState<string | null>(null)

  const repoApi = useMemo(() => createIcebergRepoApi(sessionId), [sessionId])
  const repoT = useMemo(() => createWorkspaceRepoTranslator(locale), [locale])

  const inputRef = useRef<HTMLInputElement>(null)
  const savedExpandedRef = useRef<ReadonlySet<string> | null>(null)
  const lastRevealRef = useRef<string | undefined>(undefined)

  useEffect(() => {
    void snapshots.load(sessionId, cwd)
  }, [snapshots, sessionId, cwd])

  const refresh = useCallback(() => { void snapshots.load(sessionId, cwd, true) }, [snapshots, sessionId, cwd])
  useEffect(() => bindCommands?.({ refresh }), [bindCommands, refresh])

  const readyData = 'data' in state ? state.data : undefined
  const isLoading = state.phase === 'loading'

  const activeFacets = useMemo<ReadonlySet<FacetId>>(
    () => activeFacetsFromPreferences({ includeTests, includeDocs, includeLocks }),
    [includeTests, includeDocs, includeLocks],
  )

  const view = useMemo(() => {
    if (readyData === undefined) return undefined
    return buildIcebergView(readyData.files, {
      facets: activeFacets,
      languageFilter,
      query,
      sortMode,
    })
  }, [readyData, activeFacets, languageFilter, query, sortMode])

  // Auto-expand when entering filter mode; restore prior expansion when exiting.
  const isFiltering = (query.trim() !== '') || languageFilter !== null
  useEffect(() => {
    if (isFiltering && savedExpandedRef.current === null) {
      savedExpandedRef.current = expanded
    } else if (!isFiltering && savedExpandedRef.current !== null) {
      setExpanded(savedExpandedRef.current)
      savedExpandedRef.current = null
    }
  }, [isFiltering, expanded])

  // Reveal target directory passed from the native Files tab header action.
  useEffect(() => {
    if (readyData === undefined || revealPath === undefined || revealPath === lastRevealRef.current) return
    lastRevealRef.current = revealPath
    const rel = relativizePath(readyData.root, revealPath)
    if (rel === undefined) return
    if (rel === '') {
      setCurrentPath(undefined)
      return
    }
    const ancestors = ancestorPathsOf(rel)
    setExpanded(prev => {
      const next = new Set(prev)
      for (const a of ancestors) next.add(a)
      return next
    })
    setCurrentPath(rel)
  }, [readyData, revealPath])

  const visibleRows = useMemo(() => {
    if (view === undefined) return []
    return flattenVisibleRows(view.rootChildren, expanded, view.isFiltering)
  }, [view, expanded])

  // When a freshly loaded workspace has top-level directories and nothing expanded yet, open the largest one?
  // Keep initial root clean and quiet; let the user see top-level directories & files ranked immediately.

  const toggleDirectory = useCallback((path: string) => {
    setExpanded(prev => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }, [])

  const openFileNode = useCallback((node: TreeNode) => {
    if (readyData === undefined) return
    setOpenError(undefined)
    const abs = joinWorkspacePath(readyData.root, node.path)
    const address = buildSessionFileAddress(sessionId, abs)
    const ok = openResource(address, isFloating || !paneId ? undefined : { paneId })
    if (ok === false) {
      setOpenError(t('error.openFailed'))
      return
    }
    setCurrentPath(node.path)
  }, [readyData, sessionId, isFloating, paneId, openResource, t])

  const toggleFilterBar = useCallback(() => {
    setFilterBarOpen(prev => {
      const next = !prev
      if (next) {
        queueMicrotask(() => { inputRef.current?.focus() })
      }
      return next
    })
  }, [])

  const clearFilter = useCallback(() => {
    setQuery('')
    inputRef.current?.focus()
  }, [])

  const handlePanelKeyDown = useCallback((event: KeyboardEvent<HTMLElement>) => {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return
    if (event.key === 'Escape') {
      if (query !== '') {
        event.preventDefault()
        setQuery('')
        return
      }
      if (languageFilter !== null) {
        event.preventDefault()
        setLanguageFilter(null)
        return
      }
      if (filterBarOpen) {
        event.preventDefault()
        setFilterBarOpen(false)
      }
      return
    }
    if ((event.key !== 'ArrowDown' && event.key !== 'ArrowUp') || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return
    }
    const stops = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-iceberg-filter-input], [data-iceberg-row]')]
    const idx = stops.findIndex(el => el === event.target)
    if (idx === -1) return
    const next = stops[idx + (event.key === 'ArrowDown' ? 1 : -1)]
    if (next === undefined) return
    event.preventDefault()
    next.focus()
  }, [query, languageFilter, filterBarOpen])

  const sortMenuItems = useMemo<readonly MenuEntry[]>(() => [
    { id: 'code-mixed', label: t('sort.mixed') },
    { id: 'code-dirs-first', label: t('sort.dirsFirst') },
    { id: 'name', label: t('sort.name') },
  ], [t])

  const excludedNames = useMemo(() => {
    const out: string[] = []
    if (!includeTests) out.push(t('facetName.test'))
    if (!includeDocs) out.push(t('facetName.doc'))
    if (!includeLocks) out.push(t('facetName.lock'))
    return out
  }, [includeTests, includeDocs, includeLocks, t])

  const legendSlices = useMemo(() => {
    if (view === undefined) return { chips: [], otherShare: 0, otherCode: 0 }
    const positive = view.languages.filter(l => l.code > 0)
    const primary = positive.slice(0, MAX_LEGEND_CHIPS)
    const rest = positive.slice(MAX_LEGEND_CHIPS)
    const otherCode = rest.reduce((sum, l) => sum + l.code, 0)
    const otherShare = rest.reduce((sum, l) => sum + l.share, 0)
    return { chips: primary, otherShare, otherCode }
  }, [view])

  const rootTriggerProps = (readyData !== undefined && typeof contextMenu?.getTriggerProps === 'function')
    ? contextMenu.getTriggerProps({ kind: 'directory', value: { sessionId, path: readyData.root } })
    : {}

  const summaryTooltip = view === undefined
    ? ''
    : t('metric.summaryTooltip', {
      code: formatNumber(view.rootTotals.code),
      comments: formatNumber(view.rootTotals.comments),
      blanks: formatNumber(view.rootTotals.blanks),
      files: formatNumber(view.rootTotals.fileCount),
    })

  const activeSortLabel = t(sortLabelKey(sortMode))
  const unlistedDirs = readyData?.unlistedHint ?? []
  const hintKey = readyData !== undefined && unlistedDirs.length > 0
    ? `${readyData.root}:${unlistedDirs.join(',')}`
    : null
  const showUnlistedHint = hintKey !== null && dismissedHintKey !== hintKey
  const formattedHintDirs = unlistedDirs.slice(0, 3).join(', ') + (unlistedDirs.length > 3 ? '…' : '')
  const nestedRepoCount = readyData?.nestedRepoCount ?? 0

  return (
    <div
      className="dsh-iceberg-page"
      data-iceberg-page
      data-sort-mode={sortMode}
      onKeyDown={handlePanelKeyDown}
    >
      {/* Header matching native FilesBody */}
      <div className="dsh-iceberg-header">
        {readyData !== undefined
          ? <PathLabel path={readyData.root} className="dsh-iceberg-path" data-iceberg-path {...rootTriggerProps} />
          : <span className="dsh-iceberg-path" style={{ color: 'var(--dsw-alias-label-tertiary)' }}>{t('guide.title')}</span>}

        <Tooltip label={t('repos.manage')} side="bottom" delayMs={400}>
          <button
            type="button"
            className="dsh-iceberg-tool"
            aria-label={t('repos.manage')}
            disabled={state.phase === 'no-workspace'}
            data-has-hint={showUnlistedHint || undefined}
            data-iceberg-manage-repos
            onClick={() => { setManageReposOpen(true) }}
          >
            <ManageReposIcon />
            {showUnlistedHint ? <span className="dsh-iceberg-tool-dot" aria-hidden="true" /> : null}
          </button>
        </Tooltip>

        <Menu
          open={sortMenuOpen}
          align="end"
          portal
          compact
          autoFocus
          selectedId={sortMode}
          items={sortMenuItems}
          onSelect={id => {
            if (id === 'code-mixed' || id === 'code-dirs-first' || id === 'name') {
              setOverrides(previous => ({ ...previous, defaultSort: id }))
            }
            setSortMenuOpen(false)
          }}
          onClose={() => { setSortMenuOpen(false) }}
          anchor={(
            <Tooltip label={`${t('sort.label')}: ${activeSortLabel}`} side="bottom" delayMs={400}>
              <button
                type="button"
                className="dsh-iceberg-tool"
                aria-label={`${t('sort.label')}: ${activeSortLabel}`}
                aria-haspopup="menu"
                aria-expanded={sortMenuOpen}
                data-active={sortMode !== 'name' || undefined}
                data-iceberg-sort-toggle
                onClick={() => { setSortMenuOpen(open => !open) }}
              >
                <SortBarsIcon />
              </button>
            </Tooltip>
          )}
        />

        <Tooltip label={t('refresh')} side="bottom" delayMs={400}>
          <button
            type="button"
            className="dsh-iceberg-tool"
            aria-label={t('refresh')}
            disabled={isLoading || state.phase === 'no-workspace'}
            data-iceberg-refresh
            onClick={refresh}
          >
            <IconRefreshOutlineRegular />
          </button>
        </Tooltip>

        <Tooltip label={t('filter.toggle')} side="bottom" delayMs={400}>
          <button
            type="button"
            className="dsh-iceberg-tool"
            aria-label={t('filter.toggle')}
            aria-expanded={filterBarOpen}
            aria-pressed={filterBarOpen || query !== ''}
            data-iceberg-filter-toggle
            onClick={toggleFilterBar}
          >
            <IconSearchOutlineRegular />
          </button>
        </Tooltip>
      </div>

      {/* No-workspace state */}
      {state.phase === 'no-workspace' && (
        <div className="dsh-iceberg-note" data-iceberg-state="no-workspace">
          <span>{t('noWorkspace')}</span>
        </div>
      )}

      {state.phase === 'error' && (
        <div className={readyData ? 'dsh-iceberg-hint-bar' : 'dsh-iceberg-note'} data-iceberg-state="error" role="alert">
          <span className="dsh-iceberg-error" title={state.detail}>
            {readyData
              ? t('error.refreshFailed', {
                time: new Date(readyData.scannedAt).toLocaleString(locale, { dateStyle: 'short', timeStyle: 'medium' }),
              })
              : state.code === 'native-unavailable'
                ? t('error.nativeUnavailable')
                : t('error.scanFailed', { detail: state.detail ?? state.code })}
          </span>
          <Button variant="outline" size="sm" data-iceberg-retry onClick={refresh}>
            {t('retry')}
          </Button>
        </div>
      )}

      {/* Initial loading state */}
      {isLoading && readyData === undefined && (
        <div className="dsh-iceberg-note" data-iceberg-state="loading">
          <span className="dsh-iceberg-loading-row">
            <StateDot state="ongoing" size={12} />
            <span>{t('scanning')}</span>
          </span>
        </div>
      )}

      {/* Loaded view */}
      {readyData !== undefined && view !== undefined && (
        <>
          <div className="dsh-iceberg-summary" data-iceberg-summary>
            <div className="dsh-iceberg-summary-top">
              <Tooltip label={summaryTooltip} side="bottom" delayMs={300}>
                <div className="dsh-iceberg-metric" data-iceberg-total-code={view.rootTotals.code}>
                  <span className="dsh-iceberg-metric-num">{formatNumber(view.rootTotals.code)}</span>
                  <span className="dsh-iceberg-metric-unit">{t('metric.unit')}</span>
                  <span className="dsh-iceberg-metric-files">
                    · {t('metric.files', { count: formatNumber(view.rootTotals.fileCount) })}
                  </span>
                </div>
              </Tooltip>

              <div className="dsh-iceberg-facets">
                <span className="dsh-iceberg-pill" data-locked="true" data-iceberg-facet="source">
                  {t('facet.source')}
                </span>
                <button
                  type="button"
                  className="dsh-iceberg-pill"
                  aria-pressed={includeTests}
                  data-iceberg-facet="test"
                  onClick={() => setOverrides(previous => ({ ...previous, includeTests: !includeTests }))}
                >
                  {t('facet.test')}
                </button>
                <button
                  type="button"
                  className="dsh-iceberg-pill"
                  aria-pressed={includeDocs}
                  data-iceberg-facet="doc"
                  onClick={() => setOverrides(previous => ({ ...previous, includeDocs: !includeDocs }))}
                >
                  {t('facet.doc')}
                </button>
                <button
                  type="button"
                  className="dsh-iceberg-pill"
                  aria-pressed={includeLocks}
                  data-iceberg-facet="lock"
                  onClick={() => setOverrides(previous => ({ ...previous, includeLocks: !includeLocks }))}
                >
                  {t('facet.lock')}
                </button>
              </div>
            </div>

            {view.rootTotals.code > 0 || view.languages.some(l => l.code > 0) ? (
              <>
                <div className="dsh-iceberg-bar" role="group" aria-label={t('footer.langHint')}>
                  {view.languages.filter(l => l.code > 0).map(lang => (
                    <button
                      key={lang.language}
                      type="button"
                      className="dsh-iceberg-bar-seg"
                      title={`${lang.language} · ${formatNumber(lang.code)} (${formatPct(lang.share)})`}
                      aria-label={`${lang.language} ${formatPct(lang.share)}`}
                      data-dimmed={(languageFilter !== null && languageFilter !== lang.language) || undefined}
                      style={{
                        width: `${Math.max(lang.share * 100, 0.5)}%`,
                        background: languageColor(lang.language),
                      }}
                      onClick={() => {
                        setLanguageFilter(prev => prev === lang.language ? null : lang.language)
                      }}
                    />
                  ))}
                </div>

                <div className="dsh-iceberg-legend">
                  {legendSlices.chips.map(lang => (
                    <button
                      key={lang.language}
                      type="button"
                      className="dsh-iceberg-lang-chip"
                      aria-pressed={languageFilter === lang.language}
                      data-dimmed={(languageFilter !== null && languageFilter !== lang.language) || undefined}
                      data-iceberg-lang={lang.language}
                      onClick={() => {
                        setLanguageFilter(prev => prev === lang.language ? null : lang.language)
                      }}
                    >
                      <span className="dsh-iceberg-lang-dot" style={{ background: languageColor(lang.language) }} />
                      <span>{shortLanguageName(lang.language)}</span>
                      <span className="dsh-iceberg-lang-pct">{formatPct(lang.share)}</span>
                    </button>
                  ))}
                  {legendSlices.otherCode > 0 && (
                    <span className="dsh-iceberg-lang-chip" style={{ cursor: 'default' }}>
                      <span className="dsh-iceberg-lang-dot" style={{ background: 'var(--dsw-alias-label-tertiary)' }} />
                      <span>{t('metric.other')}</span>
                      <span className="dsh-iceberg-lang-pct">{formatPct(legendSlices.otherShare)}</span>
                    </span>
                  )}
                  {languageFilter === null && (
                    <span className="dsh-iceberg-lang-hint">{t('footer.langHint')}</span>
                  )}
                </div>
              </>
            ) : null}
          </div>

          {showUnlistedHint && (
            <div className="dsh-iceberg-hint-bar" role="status" data-iceberg-unlisted-hint>
              <span className="dsh-iceberg-hint-text" title={unlistedDirs.join(', ')}>
                {t('repos.unlistedHint', { dirs: formattedHintDirs })}
              </span>
              <button
                type="button"
                className="dsh-iceberg-hint-action"
                data-iceberg-unlisted-open
                onClick={() => { setManageReposOpen(true) }}
              >
                {t('repos.unlistedAction')}
              </button>
              <Tooltip label={t('repos.dismissHint')} side="bottom" delayMs={400}>
                <button
                  type="button"
                  className="dsh-iceberg-tool"
                  style={{ width: 20, height: 20 }}
                  aria-label={t('repos.dismissHint')}
                  data-iceberg-unlisted-dismiss
                  onClick={() => { setDismissedHintKey(hintKey) }}
                >
                  <IconCloseOutlineRegular size={11} />
                </button>
              </Tooltip>
            </div>
          )}

          {filterBarOpen && (
            <div className="dsh-iceberg-search-wrap">
              <div className="dsh-iceberg-search-field">
                <span className="dsh-iceberg-search-icon" aria-hidden="true">
                  <IconSearchOutlineRegular size={14} />
                </span>
                <input
                  ref={inputRef}
                  type="search"
                  className="dsh-iceberg-search-input"
                  value={query}
                  placeholder={t('filter.placeholder')}
                  aria-label={t('filter.placeholder')}
                  autoComplete="off"
                  spellCheck={false}
                  data-iceberg-filter-input
                  onChange={event => { setQuery(event.target.value) }}
                />
                {query !== '' && (
                  <Tooltip label={t('filter.clear')} side="bottom">
                    <button
                      type="button"
                      className="dsh-iceberg-tool"
                      style={{ width: 22, height: 22 }}
                      aria-label={t('filter.clear')}
                      data-iceberg-filter-clear
                      onClick={clearFilter}
                    >
                      <IconCloseOutlineRegular size={12} />
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>
          )}

          {view.isFiltering && (
            <div className="dsh-iceberg-search-status" aria-live="polite" data-iceberg-filter-status>
              <span>{t('filter.status', { count: formatNumber(view.matchedFiles) })}</span>
              <span>{t('filter.escHint')}</span>
            </div>
          )}

          {openError !== undefined && (
            <div className="dsh-iceberg-search-status dsh-iceberg-error" role="alert">
              <span>{openError}</span>
            </div>
          )}

          <div className="dsh-iceberg-body" data-iceberg-tree>
            {visibleRows.length === 0 ? (
              <div className="dsh-iceberg-note" data-iceberg-empty>
                <span>{view.isFiltering ? t('filter.empty') : t('empty')}</span>
              </div>
            ) : (
              <ul className="dsh-iceberg-tree" role="tree">
                {visibleRows.map(({ node, depth, expanded: isExpanded }) => {
                  const isDir = node.kind === 'directory'
                  const isCurrent = node.path === currentPath
                  const share = node.parentCode > 0 ? node.totals.code / node.parentCode : 0
                  const barPct = node.siblingMaxCode > 0
                    ? Math.max((node.totals.code / node.siblingMaxCode) * 100, node.totals.code > 0 ? 3 : 0)
                    : 0
                  const rowBarColor = isDir
                    ? 'color-mix(in srgb, var(--dsw-alias-state-business-primary) 46%, transparent)'
                    : languageColor(node.language ?? '')
                  const tooltipParts = [
                    t('metric.rowTooltip', {
                      code: formatNumber(node.totals.code),
                      comments: formatNumber(node.totals.comments),
                      blanks: formatNumber(node.totals.blanks),
                    }),
                  ]
                  if (isDir) {
                    tooltipParts.push(t('metric.rowFiles', { count: formatNumber(node.totals.fileCount) }))
                  }
                  if (node.parentCode > 0) {
                    tooltipParts.push(t('metric.rowShare', { pct: (share * 100).toFixed(1) }))
                  }
                  if (node.blobsCount !== undefined && node.blobsCount > 0) {
                    tooltipParts.push(t('metric.rowBlobs', {
                      count: String(node.blobsCount),
                      code: formatNumber(node.blobsCode ?? 0),
                    }))
                  }
                  const absPath = joinWorkspacePath(readyData.root, node.path)
                  const triggerProps = typeof contextMenu?.getTriggerProps === 'function'
                    ? contextMenu.getTriggerProps({
                      kind: isDir ? 'directory' : 'file',
                      value: { sessionId, path: absPath },
                    })
                    : {}

                  return (
                    <li key={node.path} role="none">
                      <button
                        type="button"
                        className="dsh-iceberg-row"
                        role="treeitem"
                        aria-level={depth + 1}
                        aria-expanded={isDir ? isExpanded : undefined}
                        aria-current={isCurrent || undefined}
                        data-iceberg-row={node.path}
                        data-kind={node.kind}
                        data-code={node.totals.code}
                        data-zero={node.totals.code === 0 || undefined}
                        title={`${node.path} · ${tooltipParts.join('')}`}
                        style={{ paddingLeft: `${10 + depth * 20}px` }}
                        onClick={() => {
                          if (isDir) toggleDirectory(node.path)
                          else openFileNode(node)
                        }}
                        {...triggerProps}
                      >
                        <span className="dsh-iceberg-row-icon" aria-hidden="true">
                          {isDir
                            ? (isExpanded ? <IconFolderOpenRegular /> : <IconFolderCloseRegular />)
                            : <FileTypeIcon kind={classifyFileType(node.name)} size={16} />}
                        </span>
                        <span className="dsh-iceberg-row-name" data-kind={node.kind}>
                          <HighlightedName name={node.name} query={query} />
                        </span>
                        <span className="dsh-iceberg-row-stat" data-kind={node.kind}>
                          <span>{formatNumber(node.totals.code)}</span>
                          <span className="dsh-iceberg-row-bar" aria-hidden="true">
                            <i style={{ width: `${barPct}%`, background: rowBarColor }} />
                          </span>
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>
            )}
          </div>

          <div className="dsh-iceberg-foot" data-iceberg-foot>
            <span>
              {isLoading
                ? t('scanning')
                : `tokei-napi · ${Math.round(readyData.durationMs)} ms${nestedRepoCount > 0 ? ` · ${t('footer.nestedRepos', { count: formatNumber(nestedRepoCount) })}` : ''}${readyData.incremental ? ` · ${t('footer.incremental')}` : ''}${readyData.truncated ? ` · ${t('footer.truncated')}` : ''}`}
            </span>
            <span>
              {excludedNames.length > 0
                ? t('footer.excluded', { items: excludedNames.join(' / ') })
                : t('footer.allIncluded')}
            </span>
          </div>
        </>
      )}

      {manageReposOpen && (
        <RepositoryConfigDialog
          api={repoApi}
          cwd={readyData?.root ?? null}
          repositories={readyData?.repositories ?? []}
          truncation={readyData?.repositoriesTruncation ?? null}
          locale={locale}
          t={repoT}
          primitives={WORKSPACE_REPO_PRIMITIVES}
          onCancel={() => { setManageReposOpen(false) }}
          onSaved={() => {
            setManageReposOpen(false)
            refresh()
          }}
        />
      )}
    </div>
  )
}
