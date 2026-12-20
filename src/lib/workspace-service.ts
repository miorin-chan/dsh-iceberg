/**
 * Host workspace scan cache, cooperative cancellation, incremental `parseFiles` updates,
 * and authenticated `/api/iceberg.*` routes backed by `@miorin/tokei-napi`.
 */
import { createRequire } from 'node:module'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { FileCodeStat, IcebergApiResponse } from './types.js'
import { REFRESH_ROUTE, SNAPSHOT_ROUTE } from './types.js'

const require = createRequire(import.meta.url)

const DEFAULT_EXCLUDE = ['node_modules', '.git', '.hg', '.svn', '.pnpm-store', '.next', 'dist', 'build', 'target']
const MAX_DIRTY_PATHS_BEFORE_RESCAN = 64
const MUTATION_TOOLS = new Set(['write', 'edit', 'apply_patch', 'str_replace_editor'])

export interface NativeScanResult {
  readonly root: string
  readonly files: readonly FileCodeStat[]
  readonly durationMs: number
  readonly truncated: boolean
  readonly skippedUnrecognized: number
}

export interface NativeParseBatch {
  readonly files: readonly FileCodeStat[]
  readonly removed: readonly string[]
}

export interface IcebergScanner {
  isAvailable(): boolean
  scanDirectory(root: string, options: {
    readonly exclude?: readonly string[]
    readonly signal?: AbortSignal
  }): Promise<NativeScanResult>
  parseFiles(root: string, relativePaths: readonly string[]): Promise<NativeParseBatch>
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
}

export interface SessionResolver {
  getCwd(sessionId: string): { readonly found: boolean; readonly cwd?: string }
}

export interface IcebergServiceOptions {
  readonly scanner?: IcebergScanner
  readonly sessions: SessionResolver
  readonly signal: AbortSignal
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

function toRelativeIfInside(root: string, rawPath: string): string | null {
  const abs = isAbsolute(rawPath) ? rawPath : resolve(root, rawPath)
  const rel = relative(root, abs)
  if (rel === '' || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return null
  return rel.split(sep).join('/')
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
  }
}

export interface IcebergService {
  snapshot(sessionId: string | null, forceRefresh: boolean, signal?: AbortSignal): Promise<{ readonly status: number; readonly body: IcebergApiResponse }>
  observeEvent(cwd: string | undefined, event: { readonly type?: string; readonly data?: Record<string, unknown> }): void
  dispose(): void
}

/** Create the workspace scan cache and incremental update coordinator. */
export function createIcebergService(options: IcebergServiceOptions): IcebergService {
  const scanner = options.scanner ?? loadDefaultScanner()
  const cache = new Map<string, WorkspaceCacheEntry>()
  const inFlight = new Map<string, { readonly controller: AbortController; readonly promise: Promise<WorkspaceCacheEntry> }>()
  const pendingCallPaths = new Map<string, { readonly cwd: string; readonly relPath: string }>()

  const onLifetimeAbort = () => {
    for (const active of inFlight.values()) active.controller.abort()
    inFlight.clear()
  }
  options.signal.addEventListener('abort', onLifetimeAbort, { once: true })

  async function runFullScan(root: string): Promise<WorkspaceCacheEntry> {
    const existing = inFlight.get(root)
    if (existing !== undefined) return existing.promise

    const controller = new AbortController()
    const promise = (async (): Promise<WorkspaceCacheEntry> => {
      try {
        const res = await scanner.scanDirectory(root, {
          exclude: DEFAULT_EXCLUDE,
          signal: controller.signal,
        })
        const map = new Map<string, FileCodeStat>()
        for (const file of res.files) map.set(file.path, file)
        const entry: WorkspaceCacheEntry = {
          root: res.root,
          files: map,
          durationMs: res.durationMs,
          truncated: res.truncated,
          skippedUnrecognized: res.skippedUnrecognized,
          scannedAt: Date.now(),
          dirtyPaths: new Set(),
          stale: false,
        }
        cache.set(root, entry)
        if (res.root !== root) cache.set(res.root, entry)
        return entry
      } finally {
        if (inFlight.get(root)?.controller === controller) {
          inFlight.delete(root)
        }
      }
    })()

    inFlight.set(root, { controller, promise })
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
      const batch = await scanner.parseFiles(entry.root, paths)
      for (const rel of batch.removed) entry.files.delete(rel)
      for (const file of batch.files) entry.files.set(file.path, file)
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
      if (reqSignal?.aborted || options.signal.aborted) {
        return { status: 499, body: { ok: false, error: 'aborted' } }
      }
      if (!scanner.isAvailable()) {
        return { status: 503, body: { ok: false, error: 'native-unavailable', detail: 'Native @miorin/tokei-napi binary is missing for this platform.' } }
      }

      const root = resolved.cwd
      const cached = cache.get(root)
      if (!forceRefresh && cached !== undefined && !cached.stale) {
        if (cached.dirtyPaths.size === 0) {
          return { status: 200, body: toSnapshotPayload(cached, false) }
        }
        const updated = await applyIncremental(cached)
        if (updated !== undefined) {
          return { status: 200, body: updated }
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
            const entry = cache.get(pending.cwd)
            if (entry !== undefined) {
              if (entry.dirtyPaths.size >= MAX_DIRTY_PATHS_BEFORE_RESCAN) entry.stale = true
              else entry.dirtyPaths.add(pending.relPath)
            }
          }
        }
        return
      }
      if (event.type === 'workspace/changes') {
        const entry = cache.get(cwd)
        if (entry !== undefined && entry.dirtyPaths.size === 0) {
          entry.stale = true
        }
      }
    },

    dispose() {
      options.signal.removeEventListener('abort', onLifetimeAbort)
      onLifetimeAbort()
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

function readSessionId(request: Request): string | null {
  try {
    return new URL(request.url, 'http://127.0.0.1').searchParams.get('sessionId')
  } catch {
    return null
  }
}

/** Build the authenticated HTTP routes registered on `ctx.connection.fetch`. */
export function createIcebergRoutes(service: IcebergService): readonly RouteRegistration[] {
  return [
    {
      path: SNAPSHOT_ROUTE,
      methods: ['GET'],
      requestBody: 'buffered',
      async fetch(request) {
        const res = await service.snapshot(readSessionId(request), false, request.signal)
        return Response.json(res.body, {
          status: res.status,
          headers: { 'Cache-Control': 'no-store' },
        })
      },
    },
    {
      path: REFRESH_ROUTE,
      methods: ['POST'],
      requestBody: 'buffered',
      async fetch(request) {
        const res = await service.snapshot(readSessionId(request), true, request.signal)
        return Response.json(res.body, {
          status: res.status,
          headers: { 'Cache-Control': 'no-store' },
        })
      },
    },
  ]
}
