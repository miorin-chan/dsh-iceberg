/** Shared browser snapshot cache keyed by session id so tab, chip, and Files button stay in sync. */
import { fetchBridge, type TransportFetch } from '@miorin/dsh-http-bridge/client'
import { REFRESH_ROUTE, SNAPSHOT_ROUTE, type IcebergApiResponse } from '../lib/types.js'

type Snapshot = Extract<IcebergApiResponse, { ok: true; status: 'ready' }>
type ScanError = Extract<IcebergApiResponse, { ok: false }>['error']

export type SessionSnapshotState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading'; readonly data?: Snapshot }
  | { readonly phase: 'ready'; readonly data: Snapshot }
  | { readonly phase: 'no-workspace' }
  | { readonly phase: 'error'; readonly code: ScanError; readonly detail?: string; readonly data?: Snapshot }

const IDLE_STATE: SessionSnapshotState = { phase: 'idle' }

export interface SnapshotClientStore {
  get(sessionId: string, cwd: string | undefined): SessionSnapshotState
  subscribe(sessionId: string, listener: () => void): () => void
  load(sessionId: string, cwd: string | undefined, force?: boolean): Promise<void>
  dispose(): void
}

function isApiResponse(value: unknown): value is IcebergApiResponse {
  if (value === null || typeof value !== 'object' || !('ok' in value)) return false
  if (value.ok === false) return 'error' in value && typeof value.error === 'string'
  if (value.ok !== true || !('status' in value)) return false
  return value.status === 'no-workspace' || (value.status === 'ready'
    && 'root' in value && typeof value.root === 'string'
    && 'files' in value && Array.isArray(value.files)
    && 'scannedAt' in value && Number.isFinite(value.scannedAt))
}

export function createSnapshotClientStore(customFetch?: TransportFetch): SnapshotClientStore {
  const states = new Map<string, { cwd: string | undefined; state: SessionSnapshotState }>()
  const listeners = new Map<string, Set<() => void>>()
  const inFlight = new Map<string, { readonly controller: AbortController; readonly force: boolean }>()

  const notify = (sessionId: string) => {
    const set = listeners.get(sessionId)
    if (set === undefined) return
    for (const listener of set) listener()
  }

  const get = (sessionId: string, cwd: string | undefined) => {
    const entry = states.get(sessionId)
    return entry && entry.cwd === cwd ? entry.state : IDLE_STATE
  }

  return {
    get,

    subscribe(sessionId, listener) {
      let set = listeners.get(sessionId)
      if (set === undefined) {
        set = new Set()
        listeners.set(sessionId, set)
      }
      set.add(listener)
      return () => {
        set.delete(listener)
        if (set.size === 0) listeners.delete(sessionId)
      }
    },

    async load(sessionId, cwd, force = false) {
      const existing = inFlight.get(sessionId)
      if (existing !== undefined) {
        if (states.get(sessionId)?.cwd === cwd && (!force || existing.force)) return
        existing.controller.abort()
      }

      const current = get(sessionId, cwd)
      const data = 'data' in current ? current.data : undefined
      const setState = (state: SessionSnapshotState) => {
        states.set(sessionId, { cwd, state })
        notify(sessionId)
      }
      const fail = (code: ScanError, detail?: string) => {
        const keep = force && code !== 'unknown-session' && code !== 'missing-session'
        setState({ phase: 'error', code, detail, data: keep ? data : undefined })
      }

      const controller = new AbortController()
      inFlight.set(sessionId, { controller, force })
      setState({ phase: 'loading', data })

      const url = `${force ? REFRESH_ROUTE : SNAPSHOT_ROUTE}?sessionId=${encodeURIComponent(sessionId)}`
      try {
        const res = await fetchBridge(url, {
          method: force ? 'POST' : 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
          fetch: customFetch,
        })
        const json: unknown = await res.json().catch(() => undefined)
        if (controller.signal.aborted || inFlight.get(sessionId)?.controller !== controller) return

        if (!isApiResponse(json) || (!res.ok && json.ok)) {
          fail('scan-failed', `HTTP ${res.status}`)
          return
        }
        if (!json.ok) {
          fail(json.error, json.detail)
          return
        }
        if (json.status === 'no-workspace') {
          setState({ phase: 'no-workspace' })
          return
        }
        setState({ phase: 'ready', data: json })
      } catch (error) {
        if (controller.signal.aborted || inFlight.get(sessionId)?.controller !== controller) return
        fail('scan-failed', error instanceof Error ? error.message : String(error))
      } finally {
        if (inFlight.get(sessionId)?.controller === controller) {
          inFlight.delete(sessionId)
        }
      }
    },

    dispose() {
      for (const active of inFlight.values()) active.controller.abort()
      inFlight.clear()
      listeners.clear()
      states.clear()
    },
  }
}
