/**
 * Host workspace scan cache, multi-repository recursive scanning via
 * `@miorin/workspace-repositories`, cooperative cancellation, incremental
 * `parseFiles` updates, and authenticated `/api/iceberg.*` routes backed by
 * `@miorin/tokei-napi`.
 */
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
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
  previewRepositoryRule,
  probeUnlistedHint,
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
    try {
      mod = require('@miorin/tokei-napi') as typeof mod
    } catch (error) {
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
      if (typeof mod?.scanDirectory !== 'function') {
        throw new Error(`ERR_NATIVE_UNAVAILABLE: ${loadError ?? 'native module not available'}`)
      }
      return mod.scanDirectory(root, options)
    },
    async parseFiles(root, relativePaths) {
      ensureLoaded()
      if (typeof mod?.parseFiles !== 'function') {
        throw new Error(`ERR_NATIVE_UNAVAILABLE: ${loadError ?? 'native module not available'}`)
      }
      return mod.parseFiles(root, relativePaths)
    },
  }
}

function cacheKey(root: string): string {
  const norm = resolve(root)
  return process.platform === 'win32' ? norm.toLowerCase() : norm
}

function toPosixRel(from: string, to: string): string | null {
  const rel = relative(from, to)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return rel.split(sep).join('/')
}

function toRelativeIfInside(root: string, rawPath: string): string | null {
  const abs = isAbsolute(rawPath) ? rawPath : resolve(root, rawPath)
  return toPosixRel(root, abs)
}

function extractMutationPath(rawArgs: unknown, cwd: string): string | null {
  if (typeof rawArgs !== 'string' || rawArgs.length > 131_072) return null
  try {
    const parsed: unknown = JSON.parse(rawArgs)
    if (parsed === null || typeof parsed !== 'object' || !('path' in parsed)) return null
    const value = (parsed as { path?: unknown }).path
    return typeof value === 'string' && value !== '' && !value.includes('\0')
      ? toRelativeIfInside(cwd, value)
      : null
  } catch {
    return null
  }
}

function isAbortError(error: unknown): boolean {
  if (error instanceof DOMException && error.name === 'AbortError') return true
  if (error instanceof Error && error.name === 'AbortError') return true
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('ERR_ABORTED') || message.toLowerCase().includes('aborted')
}

function isNativeUnavailable(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.includes('ERR_NATIVE_UNAVAILABLE')
}

function toSnapshotPayload(entry: WorkspaceCacheEntry, incremental: boolean): IcebergApiResponse {
  const files = [...entry.files.values()].sort((a, b) => a.path.localeCompare(b.path))
  return {
    ok: true,
    status: 'ready',
    root: entry.root,
    files,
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

function repoErrorStatus(code: string): number {
  switch (code) {
    case 'no-cwd':
    case 'repository-config-conflict':
      return 409
    case 'repository-config-invalid':
    case 'repository-path-unavailable':
      return 400
    default:
      return 500
  }
}

function errorJson(status: number, code: string, message: string): { readonly status: number; readonly body: { readonly error: { readonly code: string; readonly message: string } } } {
  return { status, body: { error: { code, message } } }
}

async function mapLimited<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const idx = next
      next += 1
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

function findDeepestOwner(
  nestedRoots: readonly NestedScanRoot[],
  relPath: string,
): NestedScanRoot | undefined {
  let best: NestedScanRoot | undefined
  for (const sub of nestedRoots) {
    if (relPath.startsWith(`${sub.rel}/`)) {
      if (best === undefined || sub.rel.length > best.rel.length) {
        best = sub
      }
    }
  }
  return best
}

export type RepoRouteAnswer<T> =
  | { readonly status: 200; readonly body: T }
  | { readonly status: number; readonly body: { readonly error: { readonly code: string; readonly message: string } } }

export interface IcebergService {
  snapshot(sessionId: string | null, forceRefresh: boolean, signal?: AbortSignal): Promise<{ readonly status: number; readonly body: IcebergApiResponse }>
  repositoryConfig(sessionId: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoriesConfigDescription>>
  repositoryPreview(sessionId: string | null, kind: string | null, path: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoryPreviewAnswer>>
  repositoryScan(sessionId: string | null, signal?: AbortSignal): Promise<RepoRouteAnswer<UnlistedScanResult>>
  saveRepositoryConfig(sessionId: string | null, body: SaveRepositoriesBody, signal?: AbortSignal): Promise<RepoRouteAnswer<RepositoriesConfigDescription>>
  observeEvent(cwd: string | undefined, event: { readonly type?: string; readonly data?: Record<string, unknown> }): void
  dispose(): void
}

/** Create the workspace scan cache, shared `.dsh/repositories.json` service, and incremental update coordinator. */
export function createIcebergService(options: IcebergServiceOptions): IcebergService {
  const scanner = options.scanner ?? loadDefaultScanner()
  const fs = options.fs ?? createNodeFileSystem()
  const cache = new Map<string, WorkspaceCacheEntry>()
  const inFlight = new Map<string, { readonly controller: AbortController; readonly promise: Promise<WorkspaceCacheEntry> }>()
  const pendingCallPaths = new Map<string, { readonly cwd: string; readonly relPath: string }>()
  let disposed = false

  function invalidateWorkspace(root: string): void {
    const key = cacheKey(root)
    const active = inFlight.get(key)
    if (active !== undefined) {
      active.controller.abort()
      inFlight.delete(key)
    }
    const existing = cache.get(key)
    if (existing !== undefined) {
      existing.stale = true
    }
  }

  function resolveSession(sessionId: string | null): { readonly ok: true; readonly sessionId: string; readonly cwd: string } | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string } {
    if (typeof sessionId !== 'string' || sessionId === '') {
      return { ok: false, status: 400, code: 'bad-request', message: 'sessionId is required.' }
    }
    const resolved = options.sessions.getCwd(sessionId)
    if (!resolved.found) {
      return { ok: false, status: 404, code: 'no-session', message: 'This session is no longer available.' }
    }
    if (!resolved.cwd) {
      return { ok: false, status: 409, code: 'no-cwd', message: 'This session has no working directory.' }
    }
    return { ok: true, sessionId, cwd: resolved.cwd }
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
        const listing = await discoverWorkspaceRepositories(fs, root, signal).catch(error => {
          if (isAbortError(error)) throw error
          options.warn?.(`repository discovery failed for ${root}: ${error instanceof Error ? error.message : String(error)}`)
          return null
        })

        const canonCwd = listing?.cwd ?? resolve(root)
        const discoveredRepos: IcebergDiscoveredRepo[] = (listing?.repositories ?? []).map(repo => ({
          path: repo.path,
          name: repo.name,
          enclosing: repo.enclosing,
          availableVcs: repo.availableVcs,
          sources: repo.sources,
          ...(repo.linkedWorktree === true ? { linkedWorktree: true } : {}),
        }))

        // Collect distinct primary nested repositories strictly inside `canonCwd`.
        // Linked worktrees (and duplicates sharing a common store with an already-included
        // checkout) are skipped so code is never double-counted.
        const seenCommons: string[] = []
        for (const repo of listing?.repositories ?? []) {
          if ((repo.enclosing || sameRepoPath(repo.path, canonCwd)) && repo.commonDir !== undefined) {
            seenCommons.push(repo.commonDir)
          }
        }

        const nestedRoots: NestedScanRoot[] = []
        for (const repo of listing?.repositories ?? []) {
          if (repo.linkedWorktree === true) continue
          if (!isPathWithin(canonCwd, repo.path)) continue
          if (repo.commonDir !== undefined && seenCommons.some(known => sameRepoPath(known, repo.commonDir as string))) {
            continue
          }
          const rel = toPosixRel(canonCwd, repo.path)
          if (rel === null) continue
          if (nestedRoots.some(item => item.rel === rel)) continue
          if (repo.commonDir !== undefined) seenCommons.push(repo.commonDir)
          nestedRoots.push({ abs: repo.path, rel })
        }
        nestedRoots.sort((a, b) => a.rel.length - b.rel.length || a.rel.localeCompare(b.rel))

        // Exclude every nested root from the outer root scan so files are scanned
        // once under their deepest owning repository's own `.gitignore`.
        const outerExclude = [
          ...DEFAULT_EXCLUDE,
          ...nestedRoots.map(item => item.rel),
        ]

        const outerRes = await scanner.scanDirectory(root, {
          exclude: outerExclude,
          respectIgnore: true,
          respectParents: true,
          maxFiles: GLOBAL_MAX_FILES,
          signal,
        })

        const map = new Map<string, FileCodeStat>()
        for (const file of outerRes.files) map.set(file.path, file)
        let truncated = outerRes.truncated
        let skippedUnrecognized = outerRes.skippedUnrecognized
        let remainingBudget = Math.max(0, GLOBAL_MAX_FILES - outerRes.files.length)

        if (nestedRoots.length > 0 && !truncated) {
          const subResults = await mapLimited(nestedRoots, NESTED_SCAN_CONCURRENCY, async sub => {
            if (signal.aborted) throw new DOMException('The operation was aborted.', 'AbortError')
            if (remainingBudget <= 0) {
              truncated = true
              return null
            }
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
            const { sub, res } = item
            skippedUnrecognized += res.skippedUnrecognized
            if (res.truncated) truncated = true
            for (const file of res.files) {
              if (map.size >= GLOBAL_MAX_FILES) {
                truncated = true
                break
              }
              const prefixed = `${sub.rel}/${file.path}`
              map.set(prefixed, { ...file, path: prefixed })
            }
            remainingBudget = Math.max(0, GLOBAL_MAX_FILES - map.size)
          }
        }

        const listedRoots = (listing?.repositories ?? []).map(r => r.path)
        const listedCommons = (listing?.repositories ?? []).flatMap(r => (r.commonDir ? [r.commonDir] : []))
        const hint = await probeUnlistedHint(fs, root, signal, {
          listedRoots,
          listedCommons,
        }).catch(error => {
          if (isAbortError(error)) throw error
          return { directories: [] }
        })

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
          unlistedHint: hint.directories,
          configRevision: listing?.configRevision ?? 'absent',
          ...(listing?.configError !== undefined ? { configError: listing.configError } : {}),
        }
        cache.set(key, entry)
        const resolvedKey = cacheKey(outerRes.root)
        if (resolvedKey !== key) cache.set(resolvedKey, entry)
        return entry
      } finally {
        if (inFlight.get(key)?.controller === controller) {
          inFlight.delete(key)
        }
      }
    })()

    inFlight.set(key, { controller, promise })
    return promise
  }

  async function applyIncremental(entry: WorkspaceCacheEntry): Promise<IcebergApiResponse | undefined> {
    const paths = [...entry.dirtyPaths]
    if (paths.length === 0) return toSnapshotPayload(entry, false)
    if (paths.length > MAX_DIRTY_PATHS_BEFORE_RESCAN || entry.stale) {
      entry.stale = true
      return undefined
    }
    entry.dirtyPaths.clear()
    try {
      const start = performance.now()
      // Group mutated paths by their deepest owning repository root.
      const byOwner = new Map<string, { readonly abs: string; readonly prefix: string; readonly paths: string[] }>()
      for (const relPath of paths) {
        const owner = findDeepestOwner(entry.nestedRoots, relPath)
        const abs = owner?.abs ?? entry.root
        const prefix = owner === undefined ? '' : `${owner.rel}/`
        const localPath = owner === undefined ? relPath : relPath.slice(prefix.length)
        if (localPath === '') continue
        let bucket = byOwner.get(abs)
        if (bucket === undefined) {
          bucket = { abs, prefix, paths: [] }
          byOwner.set(abs, bucket)
        }
        bucket.paths.push(localPath)
      }

      for (const bucket of byOwner.values()) {
        const batch = await scanner.parseFiles(bucket.abs, bucket.paths)
        for (const rel of batch.removed) entry.files.delete(`${bucket.prefix}${rel}`)
        for (const file of batch.files) {
          const fullRel = `${bucket.prefix}${file.path}`
          entry.files.set(fullRel, { ...file, path: fullRel })
        }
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

  async function configRevisionChanged(root: string, cachedRevision: string, signal?: AbortSignal): Promise<boolean> {
    try {
      const target = await requireCwdTarget(fs, root, signal)
      const current = await loadRepositoriesConfig(fs, target, signal)
      return current.revision !== cachedRevision
    } catch {
      return false
    }
  }

  return {
    async snapshot(sessionId, forceRefresh, reqSignal) {
      if (typeof sessionId !== 'string' || sessionId === '') {
        return { status: 400, body: { ok: false, error: 'missing-session' } }
      }
      const resolved = options.sessions.getCwd(sessionId)
      if (!resolved.found) {
        return { status: 404, body: { ok: false, error: 'unknown-session' } }
      }
      if (!resolved.cwd) {
        return { status: 200, body: { ok: true, status: 'no-workspace' } }
      }
      if (reqSignal?.aborted || disposed) {
        return { status: 499, body: { ok: false, error: 'aborted' } }
      }
      if (!scanner.isAvailable()) {
        return { status: 503, body: { ok: false, error: 'native-unavailable', detail: 'Native @miorin/tokei-napi binary is missing for this platform.' } }
      }

      const root = resolved.cwd
      const cached = cache.get(cacheKey(root))
      if (!forceRefresh && cached !== undefined && !cached.stale) {
        // Re-check `.dsh/repositories.json` revision cheaply so edits made in VCS Panel take effect immediately.
        const changed = await configRevisionChanged(root, cached.configRevision, reqSignal)
        if (!changed) {
          if (cached.dirtyPaths.size === 0) {
            return { status: 200, body: toSnapshotPayload(cached, false) }
          }
          const updated = await applyIncremental(cached)
          if (updated !== undefined) {
            return { status: 200, body: updated }
          }
        } else {
          cached.stale = true
        }
      }

      try {
        const fresh = await runFullScan(root)
        return { status: 200, body: toSnapshotPayload(fresh, false) }
      } catch (error) {
        if (isAbortError(error)) {
          return { status: 499, body: { ok: false, error: 'aborted' } }
        }
        if (isNativeUnavailable(error)) {
          return { status: 503, body: { ok: false, error: 'native-unavailable', detail: error instanceof Error ? error.message : String(error) } }
        }
        return { status: 500, body: { ok: false, error: 'scan-failed', detail: error instanceof Error ? error.message : String(error) } }
      }
    },

    async repositoryConfig(sessionId, signal) {
      const session = resolveSession(sessionId)
      if (!session.ok) return errorJson(session.status, session.code, session.message)
      try {
        const body = await describeRepositoriesConfig(fs, session.cwd, signal)
        return { status: 200, body }
      } catch (error) {
        if (error instanceof RepositoryConfigError) return errorJson(repoErrorStatus(error.code), error.code, error.message)
        return errorJson(500, 'internal', 'The repository configuration could not be loaded.')
      }
    },

    async repositoryPreview(sessionId, kind, path, signal) {
      const session = resolveSession(sessionId)
      if (!session.ok) return errorJson(session.status, session.code, session.message)
      try {
        const body = await previewRepositoryRule(fs, session.cwd, kind, path, signal)
        return { status: 200, body }
      } catch (error) {
        if (error instanceof RepositoryConfigError) return errorJson(repoErrorStatus(error.code), error.code, error.message)
        return errorJson(500, 'internal', 'The preview could not be completed.')
      }
    },

    async repositoryScan(sessionId, signal) {
      const session = resolveSession(sessionId)
      if (!session.ok) return errorJson(session.status, session.code, session.message)
      try {
        const listing = await discoverWorkspaceRepositories(fs, session.cwd, signal)
        const roots = listing.repositories.map(repo => repo.path)
        const commons = listing.repositories.flatMap(repo => (repo.commonDir ? [repo.commonDir] : []))
        const body = await scanUnlistedRepositories(fs, session.cwd, { roots, commons }, signal)
        return { status: 200, body }
      } catch (error) {
        if (isAbortError(error)) return errorJson(499, 'aborted', 'The scan was aborted.')
        if (error instanceof RepositoryConfigError) return errorJson(repoErrorStatus(error.code), error.code, error.message)
        return errorJson(500, 'internal', 'The repository scan could not be completed.')
      }
    },

    async saveRepositoryConfig(sessionId, body, signal) {
      const session = resolveSession(sessionId)
      if (!session.ok) return errorJson(session.status, session.code, session.message)
      try {
        const saved = await saveRepositoriesConfig(fs, session.cwd, session.sessionId, body, signal)
        invalidateWorkspace(session.cwd)
        return { status: 200, body: saved }
      } catch (error) {
        if (error instanceof RepositoryConfigError) return errorJson(repoErrorStatus(error.code), error.code, error.message)
        return errorJson(500, 'internal', 'The repository configuration could not be saved.')
      }
    },

    observeEvent(cwd, event) {
      if (!cwd || typeof event?.type !== 'string') return
      const data = event.data
      if (event.type === 'tool/call' && data !== undefined) {
        const name = typeof data.name === 'string' ? data.name : ''
        const callId = typeof data.callId === 'string' ? data.callId : undefined
        if (callId !== undefined && MUTATION_TOOLS.has(name)) {
          const relPath = extractMutationPath(data.arguments, cwd)
          if (relPath !== null) {
            pendingCallPaths.set(callId, { cwd, relPath })
          }
        }
        return
      }
      if (event.type === 'tool/result' && data !== undefined) {
        const message = data.message as { isError?: boolean; source?: { callId?: string } } | undefined
        const callId = message?.source?.callId
        if (typeof callId === 'string') {
          const pending = pendingCallPaths.get(callId)
          pendingCallPaths.delete(callId)
          if (pending !== undefined && message?.isError !== true) {
            const entry = cache.get(cacheKey(pending.cwd))
            if (entry !== undefined) {
              if (pending.relPath === '.dsh/repositories.json') {
                entry.stale = true
              } else if (entry.dirtyPaths.size >= MAX_DIRTY_PATHS_BEFORE_RESCAN) {
                entry.stale = true
              } else {
                entry.dirtyPaths.add(pending.relPath)
              }
            }
          }
        }
        return
      }
      if (event.type === 'workspace/changes') {
        const entry = cache.get(cacheKey(cwd))
        if (entry !== undefined && entry.dirtyPaths.size === 0) {
          entry.stale = true
        }
      }
    },

    dispose() {
      disposed = true
      for (const active of inFlight.values()) active.controller.abort()
      inFlight.clear()
      cache.clear()
      pendingCallPaths.clear()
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
  try {
    return new URL(request.url, 'http://127.0.0.1').searchParams.get(key)
  } catch {
    return null
  }
}

function jsonResponse(status: number, body: unknown): Response {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}

function makeSnapshotRoute(
  service: IcebergService,
  path: string,
  method: 'GET' | 'POST',
  forceRefresh: boolean,
): RouteRegistration {
  return {
    path,
    methods: [method],
    requestBody: 'buffered',
    async fetch(request) {
      const res = await service.snapshot(readParam(request, 'sessionId'), forceRefresh, request.signal)
      return jsonResponse(res.status, res.body)
    },
  }
}

/** Build all authenticated HTTP routes registered on `ctx.connection.fetch`. */
export function createIcebergRoutes(service: IcebergService): readonly RouteRegistration[] {
  return [
    makeSnapshotRoute(service, SNAPSHOT_ROUTE, 'GET', false),
    makeSnapshotRoute(service, REFRESH_ROUTE, 'POST', true),
    {
      path: REPO_CONFIG_ROUTE,
      methods: ['GET', 'POST'],
      requestBody: 'buffered',
      async fetch(request) {
        if (request.method === 'GET') {
          const res = await service.repositoryConfig(readParam(request, 'sessionId'), request.signal)
          return jsonResponse(res.status, res.body)
        }
        const site = request.headers.get('sec-fetch-site')
        if (site !== null && site !== 'same-origin' && site !== 'none') {
          return jsonResponse(403, { error: { code: 'forbidden', message: 'Cross-site repository config writes are forbidden.' } })
        }
        let body: Record<string, unknown>
        try {
          const parsed: unknown = await request.json()
          if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return jsonResponse(400, { error: { code: 'repository-config-invalid', message: 'Expected a JSON object.' } })
          }
          body = parsed as Record<string, unknown>
        } catch {
          return jsonResponse(400, { error: { code: 'repository-config-invalid', message: 'Invalid JSON request body.' } })
        }
        const sessionId = typeof body.sessionId === 'string' ? body.sessionId : readParam(request, 'sessionId')
        const res = await service.saveRepositoryConfig(
          sessionId,
          {
            revision: body.revision,
            scanDirectories: body.scanDirectories,
            repositories: body.repositories,
            repositoryLimit: body.repositoryLimit,
            backends: body.backends,
          },
          request.signal,
        )
        return jsonResponse(res.status, res.body)
      },
    },
    {
      path: REPO_PREVIEW_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const res = await service.repositoryPreview(
          readParam(request, 'sessionId'),
          readParam(request, 'kind'),
          readParam(request, 'path'),
          request.signal,
        )
        return jsonResponse(res.status, res.body)
      },
    },
    {
      path: REPO_SCAN_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const res = await service.repositoryScan(readParam(request, 'sessionId'), request.signal)
        return jsonResponse(res.status, res.body)
      },
    },
  ]
}
