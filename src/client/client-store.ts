/** Shared browser snapshot cache keyed by session id so tab, chip, and Files button stay in sync. */
import { REFRESH_ROUTE, SNAPSHOT_ROUTE, type IcebergApiResponse } from '../lib/types.js'

export type SessionSnapshotState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'loading'; readonly previous?: Extract<IcebergApiResponse, { ok: true; status: 'ready' }> }
  | { readonly phase: 'ready'; readonly data: Extract<IcebergApiResponse, { ok: true; status: 'ready' }> }
  | { readonly phase: 'no-workspace' }
  | { readonly phase: 'error'; readonly code: string; readonly detail?: string }

const IDLE_STATE: SessionSnapshotState = { phase: 'idle' }

type TransportFetch = (input: string, init?: RequestInit) => Promise<Response>

function resolveFetch(injected?: TransportFetch): TransportFetch | undefined {
  if (injected !== undefined) return injected
  const host = globalThis as { __DSH_TRANSPORT__?: { fetch?: TransportFetch }; fetch?: TransportFetch }
  if (typeof host.__DSH_TRANSPORT__?.fetch === 'function') return host.__DSH_TRANSPORT__.fetch
  if (typeof host.fetch === 'function') return host.fetch.bind(globalThis)
  return undefined
}

export interface SnapshotClientStore {
  get(sessionId: string): SessionSnapshotState
  subscribe(sessionId: string, listener: () => void): () => void
  load(sessionId: string, force?: boolean): Promise<void>
  dispose(): void
}

function isApiResponse(value: unknown): value is IcebergApiResponse {
  return value !== null && typeof value === 'object' && 'ok' in value && typeof (value as { ok: unknown }).ok === 'boolean'
}

export function createSnapshotClientStore(customFetch?: TransportFetch): SnapshotClientStore {
  const states = new Map<string, SessionSnapshotState>()
  const listeners = new Map<string, Set<() => void>>()
  const inFlight = new Map<string, { readonly controller: AbortController; readonly force: boolean }>()

  const notify = (sessionId: string) => {
    const set = listeners.get(sessionId)
    if (set === undefined) return
    for (const listener of set) listener()
  }

  const setState = (sessionId: string, next: SessionSnapshotState) => {
    states.set(sessionId, next)
    notify(sessionId)
  }

  return {
    get(sessionId) {
      return states.get(sessionId) ?? IDLE_STATE
    },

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

    async load(sessionId, force = false) {
      const existing = inFlight.get(sessionId)
      if (existing !== undefined && (!force || existing.force)) return
      if (existing !== undefined && force) {
        existing.controller.abort()
      }

      const fetchFn = resolveFetch(customFetch)
      if (fetchFn === undefined) {
        setState(sessionId, { phase: 'error', code: 'scan-failed', detail: 'Fetch transport unavailable' })
        return
      }

      const prevState = states.get(sessionId)
      const previous = prevState?.phase === 'ready'
        ? prevState.data
        : prevState?.phase === 'loading'
          ? prevState.previous
          : undefined

      const controller = new AbortController()
      inFlight.set(sessionId, { controller, force })
      setState(sessionId, { phase: 'loading', ...(previous !== undefined ? { previous } : {}) })

      const url = `${force ? REFRESH_ROUTE : SNAPSHOT_ROUTE}?sessionId=${encodeURIComponent(sessionId)}`
      try {
        const res = await fetchFn(url, {
          method: force ? 'POST' : 'GET',
          signal: controller.signal,
          headers: { Accept: 'application/json' },
        })
        const json: unknown = await res.json().catch(() => undefined)
        if (controller.signal.aborted || inFlight.get(sessionId)?.controller !== controller) return

        if (!isApiResponse(json)) {
          setState(sessionId, { phase: 'error', code: 'scan-failed', detail: `HTTP ${res.status}` })
          return
        }
        if (!json.ok) {
          setState(sessionId, { phase: 'error', code: json.error, detail: json.detail })
          return
        }
        if (json.status === 'no-workspace') {
          setState(sessionId, { phase: 'no-workspace' })
          return
        }
        setState(sessionId, { phase: 'ready', data: json })
      } catch (error) {
        if (controller.signal.aborted || inFlight.get(sessionId)?.controller !== controller) return
        setState(sessionId, {
          phase: 'error',
          code: 'scan-failed',
          detail: error instanceof Error ? error.message : String(error),
        })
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
