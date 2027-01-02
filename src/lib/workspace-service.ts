/**
 * Host workspace scan cache, multi-repository recursive scanning via
 * `@miorin/workspace-repositories`, cooperative cancellation, incremental
 * `parseFiles` updates, and authenticated `/api/iceberg.*` routes backed by
 * `@miorin/tokei-napi`.
 */
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-tool-registry-ptc/types'
import type { WorkspaceChangesSummary } from '@deepseek-ai/dsh-workspace-changes/types'
import type { ParsedFileBatch, WorkspaceScanResult } from '@miorin/tokei-napi'
import type { FileCodeStat, IcebergApiResponse, IcebergDiscoveredRepo } from './types.js'
import {
  REFRESH_ROUTE,
  REPO_CONFIG_ROUTE,
  REPO_PREVIEW_ROUTE,
  REPO_SCAN_ROUTE,
  SNAPSHOT_ROUTE,
} from './types.js'
import {
  createNodeFileSystem,
  describeRepositoriesConfig,
  discoverWorkspaceRepositories,
  isPathWithin,
  loadRepositoriesConfig,
  mapLimited,
  previewRepositoryRule,
  REPOSITORIES_CONFIG_DIR,
  REPOSITORIES_CONFIG_FILE,
  RepositoryConfigError,
  requireCwdTarget,
  sameRepoPath,
  saveRepositoriesConfig,
  scanUnlistedRepositories,
} from './workspace-repositories.js'
import type {
  DiscoveryTruncation,
  RepositoriesConfigDescription,
  RepositoryPreviewAnswer,
  SaveRepositoriesBody,
  UnlistedScanResult,
  WorkspaceFileSystem,
} from './workspace-repositories.js'

const require = createRequire(import.meta.url)

const DEFAULT_EXCLUDE = ['node_modules', '.git', '.jj', '.hg', '.svn', '.pnpm-store', '.next', 'dist', 'build', 'target']
const GLOBAL_MAX_FILES = 50_000
const NESTED_SCAN_CONCURRENCY = 6
const MAX_DIRTY_PATHS_BEFORE_RESCAN = 64
const MUTATION_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])

const REPO_ERROR_STATUS: Readonly<Record<string, number>> = {
  'no-cwd': 409,
  'repository-config-conflict': 409,
  'repository-config-invalid': 400,
  'repository-path-unavailable': 400,
}

export interface IcebergScanner {
  isAvailable(): boolean
  scanDirectory(root: string, options: {
    readonly exclude?: readonly string[]
    readonly respectIgnore?: boolean
    readonly respectParents?: boolean
    readonly maxFiles?: number
    readonly signal?: AbortSignal
  }): Promise<WorkspaceScanResult>
  parseFiles(root: string, relativePaths: readonly string[]): Promise<ParsedFileBatch>
}

interface NestedScanRoot {
  readonly abs: string
  readonly rel: string
}

interface WorkspaceCacheEntry {
  root: string
  files: Map<string, FileCodeStat>
  durationMs: number
  truncated: boolean
  skippedUnrecognized: number
  scannedAt: number
  dirtyPaths: Set<string>
  stale: boolean
  nestedRoots: readonly NestedScanRoot[]
  repositories: readonly IcebergDiscoveredRepo[]
  repositoriesTruncation: DiscoveryTruncation | null
  unlistedHint: readonly string[]
  configRevision: string
  configError?: string
}

export interface SessionResolver {
  getCwd(sessionId: string): { readonly found: boolean; readonly cwd?: string }
}

export interface IcebergServiceOptions {
  readonly scanner?: IcebergScanner
  readonly fs?: WorkspaceFileSystem
  readonly sessions: SessionResolver
  readonly warn?: (message: string) => void
}

function loadDefaultScanner(): IcebergScanner {
  let mod: {
    isNativeAvailable?: () => boolean
    scanDirectory?: IcebergScanner['scanDirectory']
    parseFiles?: IcebergScanner['parseFiles']
  } | undefined
  let loadError: string | undefined

  const ensureLoaded = () => {
    if (mod !== undefined || loadError !== undefined) return
    try { mod = require('@miorin/tokei-napi') as typeof mod } catch (error) {
      loadError = error instanceof Error ? error.message : String(error)
    }
  }

  return {
    isAvailable() {
      ensureLoaded()
      return typeof mod?.isNativeAvailable === 'function' ? mod.isNativeAvailable() : false
    },
    async scanDirectory(root, options) {
      ensureLoaded()
      if (typeof mod?.scanDirectory !== 'function') throw new Error(`ERR_NATIVE_UNAVAILABLE: ${loadError ?? 'native module not available'}`)
      return mod.scanDirectory(root, options)
    },
    async parseFiles(root, relativePaths) {
      ensureLoaded()
      if (typeof mod?.parseFiles !== 'function') throw new Error(`ERR_NATIVE_UNAVAILABLE: ${loadError ?? 'native module not available'}`)
      return mod.parseFiles(root, relativePaths)
    },
  }
}

const cacheKey = (root: string) => (process.platform === 'win32' ? resolve(root).toLowerCase() : resolve(root))

function toPosixRel(from: string, to: string): string | null {
  const rel = relative(from, to)
  return rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? null : rel.split(sep).join('/')
}

interface Mutation {
  readonly cwd: string
  /** A patch or an unresolvable target requires a full scan on success. */
  readonly relPath: string | null
}

function parseMutation(cwd: string, name: string, args: unknown): Mutation | undefined {
  if (!MUTATION_TOOLS.has(name)) return undefined
  const broad = { cwd, relPath: null }
  if (name === 'apply_patch') return broad
  // Native calls log raw JSON. PTC settlements already contain parsed arguments.
  if (typeof args === 'string') {
    if (args.length > 131_072) return broad
    try { args = JSON.parse(args) } catch { return broad }
  }
  if (args === null || typeof args !== 'object') return broad
  if (name === 'str_replace_editor' && 'command' in args && args.command === 'view') return undefined
  const path = 'file_path' in args ? args.file_path : 'path' in args ? args.path : undefined
  if (typeof path !== 'string' || path === '' || path.includes('\0')) return broad
  const relPath = toPosixRel(cwd, resolve(cwd, path))
  return relPath === null ? undefined : { cwd, relPath }
}

function isAbortError(error: unknown): boolean {
  if ((error instanceof DOMException || error instanceof Error) && error.name === 'AbortError') return true
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('ERR_ABORTED') || message.toLowerCase().includes('aborted')
}

function toSnapshotPayload(entry: WorkspaceCacheEntry, incremental: boolean): IcebergApiResponse {
  return {
    ok: true,
    status: 'ready',
    root: entry.root,
    files: [...entry.files.values()].sort((a, b) => a.path.localeCompare(b.path)),
    durationMs: entry.durationMs,
    truncated: entry.truncated,
    skippedUnrecognized: entry.skippedUnrecognized,
    scannedAt: entry.scannedAt,
    incremental,
    repositories: entry.repositories,
    repositoriesTruncation: entry.repositoriesTruncation,
    nestedRepoCount: entry.nestedRoots.length,
    unlistedHint: entry.unlistedHint,
    configRevision: entry.configRevision,
    ...(entry.configError !== undefined ? { configError: entry.configError } : {}),
  }
}

function findDeepestOwner(nestedRoots: readonly NestedScanRoot[], relPath: string): NestedScanRoot | undefined {
  let best: NestedScanRoot | undefined
  for (const sub of nestedRoots) {
    if (relPath.startsWith(`${sub.rel}/`) && (best === undefined || sub.rel.length > best.rel.length)) best = sub
  }
  return best
}

const errorJson = (status: number, code: string, message: string) => ({ status, body: { error: { code, message } } } as const)

export type RepoRouteAnswer<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly error: { readonly code: string; readonly message: string } } }

export interface IcebergService {
  snapshot(sessionId: string | null, forceRefresh: boolean, signal?: AbortSignal): Promise<{ readonly status: number; readonly body: IcebergApiResponse }>
  repositoryConfig(sessionId: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoriesConfigDescription>>
  repositoryPreview(sessionId: string | null, kind: string | null, path: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoryPreviewAnswer>>
  repositoryScan(sessionId: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<UnlistedScanResult>>
  saveRepositoryConfig(sessionId: string | null, body: SaveRepositoriesBody, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoriesConfigDescription>>
  observeEvent(cwd: string | undefined, event: SessionEvent, summary?: WorkspaceChangesSummary): void
  dispose(): void
}

/** Create the workspace scan cache, shared `.kanon/repositories.json` service, and incremental update coordinator. */
export function createIcebergService(options: IcebergServiceOptions): IcebergService {
  const scanner = options.scanner ?? loadDefaultScanner()
  const fs = options.fs ?? createNodeFileSystem()
  const cache = new Map<string, WorkspaceCacheEntry>()
  const inFlight = new Map<string, { readonly controller: AbortController; readonly promise: Promise<WorkspaceCacheEntry> }>()
  const pendingMutations = new Map<SessionEvent<'tool/call'>['data']['callId'], Mutation>()
  let disposed = false

  function markDirty(change: Mutation | undefined): void {
    if (change === undefined) return
    const entry = cache.get(cacheKey(change.cwd))
    if (entry === undefined) return
    const { relPath } = change
    // Newly seen paths must go through directory discovery and its ignore rules.
    if (relPath === null || !entry.files.has(relPath) || relPath === `${REPOSITORIES_CONFIG_DIR}/${REPOSITORIES_CONFIG_FILE}`
      || entry.dirtyPaths.size >= MAX_DIRTY_PATHS_BEFORE_RESCAN) {
      entry.stale = true
    } else {
      entry.dirtyPaths.add(relPath)
    }
  }

  function invalidateWorkspace(root: string): void {
    const key = cacheKey(root)
    const active = inFlight.get(key)
    if (active !== undefined) { active.controller.abort(); inFlight.delete(key) }
    const existing = cache.get(key)
    if (existing !== undefined) existing.stale = true
  }

  async function runRepoRoute<T>(
    sessionId: string | null,
    fallbackMessage: string,
    fn: (session: { readonly sessionId: string; readonly cwd: string }) => Promise<T>,
  ): Promise<RepoRouteAnswer<T>> {
    if (typeof sessionId !== 'string' || sessionId === '') return errorJson(400, 'bad-request', 'sessionId is required.')
    const resolved = options.sessions.getCwd(sessionId)
    if (!resolved.found) return errorJson(404, 'no-session', 'This session is no longer available.')
    if (!resolved.cwd) return errorJson(409, 'no-cwd', 'This session has no working directory.')
    try {
      return { status: 200, body: await fn({ sessionId, cwd: resolved.cwd }) }
    } catch (error) {
      if (isAbortError(error)) return errorJson(499, 'aborted', 'The request was aborted.')
      if (error instanceof RepositoryConfigError) return errorJson(REPO_ERROR_STATUS[error.code] ?? 500, error.code, error.message)
      return errorJson(500, 'internal', fallbackMessage)
    }
  }

  async function runFullScan(root: string): Promise<WorkspaceCacheEntry> {
    const key = cacheKey(root)
    const existing = inFlight.get(key)
    if (existing !== undefined) return existing.promise

    const controller = new AbortController()
    const promise = (async (): Promise<WorkspaceCacheEntry> => {
      const startedAt = performance.now()
      try {
        const signal = controller.signal
        const listing = await discoverWorkspaceRepositories(fs, root, signal, { includeUnlistedHint: true }).catch(error => {
          if (isAbortError(error)) throw error
          options.warn?.(`repository discovery failed for ${root}: ${error instanceof Error ? error.message : String(error)}`)
          return null
        })

        const canonCwd = listing?.cwd ?? resolve(root)
        const repos = listing?.repositories ?? []
        const discoveredRepos: IcebergDiscoveredRepo[] = repos.map(repo => ({
          path: repo.path,
          name: repo.name,
          enclosing: repo.enclosing,
          sources: repo.sources,
          ...(repo.linkedWorktree === true ? { linkedWorktree: true } : {}),
        }))

        // Collect distinct primary nested repos strictly inside `canonCwd`, skipping
        // linked worktrees and checkouts sharing a common store to avoid double-counting.
        const seenCommons = repos
          .filter(r => (r.enclosing || sameRepoPath(r.path, canonCwd)) && r.commonDir !== undefined)
          .map(r => r.commonDir as string)
        const nestedRoots: NestedScanRoot[] = []
        for (const repo of repos) {
          if (repo.linkedWorktree === true || !isPathWithin(canonCwd, repo.path)) continue
          if (repo.commonDir !== undefined && seenCommons.some(k => sameRepoPath(k, repo.commonDir as string))) continue
          const rel = toPosixRel(canonCwd, repo.path)
          if (rel === null || nestedRoots.some(item => item.rel === rel)) continue
          if (repo.commonDir !== undefined) seenCommons.push(repo.commonDir)
          nestedRoots.push({ abs: repo.path, rel })
        }
        nestedRoots.sort((a, b) => a.rel.length - b.rel.length || a.rel.localeCompare(b.rel))

        const outerRes = await scanner.scanDirectory(root, {
          exclude: [...DEFAULT_EXCLUDE, ...nestedRoots.map(item => item.rel)],
          respectIgnore: true,
          respectParents: true,
          maxFiles: GLOBAL_MAX_FILES,
          signal,
        })

        const map = new Map<string, FileCodeStat>(outerRes.files.map(file => [file.path, file]))
        let truncated = outerRes.truncated
        let skippedUnrecognized = outerRes.skippedUnrecognized
        let remainingBudget = Math.max(0, GLOBAL_MAX_FILES - outerRes.files.length)

        if (nestedRoots.length > 0 && !truncated) {
          const subResults = await mapLimited(nestedRoots, NESTED_SCAN_CONCURRENCY, async sub => {
            if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
            if (remainingBudget <= 0) { truncated = true; return null }
            const deeperExcludes = nestedRoots
              .filter(other => other.rel !== sub.rel && other.rel.startsWith(`${sub.rel}/`))
              .map(other => other.rel.slice(sub.rel.length + 1))
            const res = await scanner.scanDirectory(sub.abs, {
              exclude: [...DEFAULT_EXCLUDE, ...deeperExcludes],
              respectIgnore: true,
              respectParents: false,
              maxFiles: Math.max(1, remainingBudget),
              signal,
            })
            return { sub, res }
          })

          for (const item of subResults) {
            if (item === null) continue
            skippedUnrecognized += item.res.skippedUnrecognized
            if (item.res.truncated) truncated = true
            for (const file of item.res.files) {
              if (map.size >= GLOBAL_MAX_FILES) { truncated = true; break }
              const prefixed = `${item.sub.rel}/${file.path}`
              map.set(prefixed, { ...file, path: prefixed })
            }
            remainingBudget = Math.max(0, GLOBAL_MAX_FILES - map.size)
          }
        }

        const entry: WorkspaceCacheEntry = {
          root: outerRes.root,
          files: map,
          durationMs: Math.max(outerRes.durationMs, performance.now() - startedAt),
          truncated,
          skippedUnrecognized,
          scannedAt: Date.now(),
          dirtyPaths: new Set(),
          stale: false,
          nestedRoots,
          repositories: discoveredRepos,
          repositoriesTruncation: listing?.truncation ?? null,
          unlistedHint: listing?.unlistedHint ?? [],
          configRevision: listing?.configRevision ?? 'absent',
          ...(listing?.configError !== undefined ? { configError: listing.configError } : {}),
        }
        cache.set(key, entry)
        const resolvedKey = cacheKey(outerRes.root)
        if (resolvedKey !== key) cache.set(resolvedKey, entry)
        return entry
      } finally {
        if (inFlight.get(key)?.controller === controller) inFlight.delete(key)
      }
    })()

    inFlight.set(key, { controller, promise })
    return promise
  }

  async function applyIncremental(entry: WorkspaceCacheEntry): Promise<IcebergApiResponse | undefined> {
    const paths = [...entry.dirtyPaths]
    if (paths.length === 0) return toSnapshotPayload(entry, false)
    if (paths.length > MAX_DIRTY_PATHS_BEFORE_RESCAN || entry.stale) { entry.stale = true; return undefined }
    entry.dirtyPaths.clear()
    try {
      const start = performance.now()
      const byOwner = new Map<string, { readonly abs: string; readonly prefix: string; readonly paths: string[] }>()
      for (const relPath of paths) {
        const owner = findDeepestOwner(entry.nestedRoots, relPath)
        const abs = owner?.abs ?? entry.root
        const prefix = owner === undefined ? '' : `${owner.rel}/`
        const localPath = owner === undefined ? relPath : relPath.slice(prefix.length)
        if (localPath === '') continue
        let bucket = byOwner.get(abs)
        if (bucket === undefined) { bucket = { abs, prefix, paths: [] }; byOwner.set(abs, bucket) }
        bucket.paths.push(localPath)
      }
      for (const bucket of byOwner.values()) {
        const batch = await scanner.parseFiles(bucket.abs, bucket.paths)
        for (const rel of batch.removed) entry.files.delete(`${bucket.prefix}${rel}`)
        for (const file of batch.files) entry.files.set(`${bucket.prefix}${file.path}`, { ...file, path: `${bucket.prefix}${file.path}` })
      }
      entry.durationMs = Math.max(0, performance.now() - start)
      entry.scannedAt = Date.now()
      return toSnapshotPayload(entry, true)
    } catch (error) {
      options.warn?.(`incremental parse failed for ${entry.root}: ${error instanceof Error ? error.message : String(error)}`)
      entry.stale = true
      return undefined
    }
  }

  return {
    async snapshot(sessionId, forceRefresh, reqSignal) {
      if (typeof sessionId !== 'string' || sessionId === '') return { status: 400, body: { ok: false, error: 'missing-session' } }
      const resolved = options.sessions.getCwd(sessionId)
      if (!resolved.found) return { status: 404, body: { ok: false, error: 'unknown-session' } }
      if (!resolved.cwd) return { status: 200, body: { ok: true, status: 'no-workspace' } }
      if (reqSignal?.aborted || disposed) return { status: 499, body: { ok: false, error: 'aborted' } }
      if (!scanner.isAvailable()) {
        return { status: 503, body: { ok: false, error: 'native-unavailable', detail: 'Native @miorin/tokei-napi binary is missing for this platform.' } }
      }

      const root = resolved.cwd
      const cached = cache.get(cacheKey(root))
      if (!forceRefresh && cached !== undefined && !cached.stale) {
        const configChanged = await requireCwdTarget(fs, root, reqSignal)
          .then(target => loadRepositoriesConfig(fs, target, reqSignal))
          .then(current => current.revision !== cached.configRevision)
          .catch(() => false)
        if (configChanged) {
          cached.stale = true
        } else if (cached.dirtyPaths.size === 0) {
          return { status: 200, body: toSnapshotPayload(cached, false) }
        } else {
          const updated = await applyIncremental(cached)
          if (updated !== undefined) return { status: 200, body: updated }
        }
      }

      try {
        return { status: 200, body: toSnapshotPayload(await runFullScan(root), false) }
      } catch (error) {
        if (isAbortError(error)) return { status: 499, body: { ok: false, error: 'aborted' } }
        const detail = error instanceof Error ? error.message : String(error)
        return detail.includes('ERR_NATIVE_UNAVAILABLE')
          ? { status: 503, body: { ok: false, error: 'native-unavailable', detail } }
          : { status: 500, body: { ok: false, error: 'scan-failed', detail } }
      }
    },

    repositoryConfig: (sessionId, signal) => runRepoRoute(
      sessionId,
      'The repository configuration could not be loaded.',
      ({ cwd }) => describeRepositoriesConfig(fs, cwd, signal),
    ),

    repositoryPreview: (sessionId, kind, path, signal) => runRepoRoute(
      sessionId,
      'The preview could not be completed.',
      ({ cwd }) => previewRepositoryRule(fs, cwd, kind, path, signal),
    ),

    repositoryScan: (sessionId, signal) => runRepoRoute(
      sessionId,
      'The repository scan could not be completed.',
      async ({ cwd }) => {
        const listing = await discoverWorkspaceRepositories(fs, cwd, signal)
        return scanUnlistedRepositories(fs, cwd, {
          roots: listing.repositories.map(r => r.path),
          commons: listing.repositories.flatMap(r => (r.commonDir ? [r.commonDir] : [])),
        }, signal)
      },
    ),

    saveRepositoryConfig: (sessionId, body, signal) => runRepoRoute(
      sessionId,
      'The repository configuration could not be saved.',
      async ({ sessionId: sid, cwd }) => {
        const saved = await saveRepositoriesConfig(fs, cwd, sid, body, signal)
        invalidateWorkspace(cwd)
        return saved
      },
    ),

    observeEvent(cwd, event, summary) {
      if (event.type === 'tool/result') {
        const { message } = event.data
        const { callId } = message.source
        const pending = pendingMutations.get(callId)
        pendingMutations.delete(callId)
        if (!message.isError) markDirty(pending)
        return
      }
      if (event.type === 'workspace/changes') {
        const root = summary?.cwd ?? cwd
        if (!root) return
        const entry = cache.get(cacheKey(root))
        if (entry === undefined) return
        // A shell command can change other files in the same turn as a known edit.
        if (!summary || summary.total !== summary.files.length || summary.files.some(file => {
          const path = toPosixRel(root, resolve(root, file.path))
          return path !== null && !entry.dirtyPaths.has(path)
        })) entry.stale = true
        return
      }
      if (!cwd) return
      if (event.type === 'tool/call') {
        const change = parseMutation(cwd, event.data.name, event.data.arguments)
        if (change !== undefined) pendingMutations.set(event.data.callId, change)
      } else if (event.type === 'tool/ptc-dispatch' && !event.data.isError) {
        markDirty(parseMutation(cwd, event.data.name, event.data.arguments))
      }
    },

    dispose() {
      disposed = true
      for (const active of inFlight.values()) active.controller.abort()
      inFlight.clear()
      cache.clear()
      pendingMutations.clear()
    },
  }
}

export interface RouteRegistration {
  readonly path: string
  readonly methods: readonly ('GET' | 'POST')[]
  readonly requestBody: 'buffered'
  fetch(request: Request): Promise<Response>
}

function readParam(request: Request, key: string): string | null {
  try { return new URL(request.url, 'http://127.0.0.1').searchParams.get(key) } catch { return null }
}

const jsonResponse = (status: number, body: unknown) => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })

function route(
  path: string,
  methods: readonly ('GET' | 'POST')[],
  handler: (request: Request) => Promise<{ readonly status: number; readonly body: unknown }>,
): RouteRegistration {
  return {
    path,
    methods,
    requestBody: 'buffered',
    async fetch(request) {
      const res = await handler(request)
      return jsonResponse(res.status, res.body)
    },
  }
}

/** Build all authenticated HTTP routes registered on `ctx.connection.fetch`. */
export function createIcebergRoutes(service: IcebergService): readonly RouteRegistration[] {
  return [
    route(SNAPSHOT_ROUTE, ['GET'], req => service.snapshot(readParam(req, 'sessionId'), false, req.signal)),
    route(REFRESH_ROUTE, ['POST'], req => service.snapshot(readParam(req, 'sessionId'), true, req.signal)),
    route(REPO_PREVIEW_ROUTE, ['GET'], req => service.repositoryPreview(readParam(req, 'sessionId'), readParam(req, 'kind'), readParam(req, 'path'), req.signal)),
    route(REPO_SCAN_ROUTE, ['GET'], req => service.repositoryScan(readParam(req, 'sessionId'), req.signal)),
    route(REPO_CONFIG_ROUTE, ['GET', 'POST'], async req => {
      if (req.method === 'GET') return service.repositoryConfig(readParam(req, 'sessionId'), req.signal)
      const site = req.headers.get('sec-fetch-site')
      if (site !== null && site !== 'same-origin' && site !== 'none') {
        return errorJson(403, 'forbidden', 'Cross-site repository config writes are forbidden.')
      }
      let parsed: unknown
      try { parsed = await req.json() } catch {
        return errorJson(400, 'repository-config-invalid', 'Invalid JSON request body.')
      }
      if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return errorJson(400, 'repository-config-invalid', 'Expected a JSON object.')
      }
      const body = parsed as Record<string, unknown>
      if ('backends' in body) {
        return errorJson(400, 'repository-config-invalid', 'Repository tool preferences are no longer supported.')
      }
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : readParam(req, 'sessionId')
      return service.saveRepositoryConfig(sessionId, {
        revision: body.revision,
        scanDirectories: body.scanDirectories,
        repositories: body.repositories,
        repositoryLimit: body.repositoryLimit,
        migrate: body.migrate,
      }, req.signal)
    }),
  ]
}
