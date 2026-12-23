/** Browser transport adapter implementing `@miorin/workspace-repositories` `RepositoryConfigApi`. */

import type {
  RepositoriesConfigDescription,
  RepositoryPreviewAnswer,
  SaveRepositoriesPayload,
  UnlistedScanResult,
} from '@miorin/workspace-repositories/core'
import type { RepositoryConfigApi } from '@miorin/workspace-repositories/react'
import { REPO_CONFIG_ROUTE, REPO_PREVIEW_ROUTE, REPO_SCAN_ROUTE } from '../lib/types.js'

type TransportFetch = (input: string, init?: RequestInit) => Promise<Response>

function resolveFetch(customFetch?: TransportFetch): TransportFetch {
  if (customFetch !== undefined) return customFetch
  const host = globalThis as { __DSH_TRANSPORT__?: { fetch?: TransportFetch }; fetch?: TransportFetch }
  if (typeof host.__DSH_TRANSPORT__?.fetch === 'function') return host.__DSH_TRANSPORT__.fetch
  if (typeof host.fetch === 'function') return host.fetch.bind(globalThis)
  throw Object.assign(new Error('Fetch transport unavailable'), { code: 'network' })
}

async function requestJson<T>(url: string, init: RequestInit, customFetch?: TransportFetch): Promise<T> {
  const res = await resolveFetch(customFetch)(url, { credentials: 'same-origin', cache: 'no-store', ...init })
  let body: unknown = null
  try { body = await res.json() } catch { body = null }
  if (!res.ok) {
    const err = body !== null && typeof body === 'object' && 'error' in body
      ? (body as { error?: { code?: unknown; message?: unknown } }).error
      : undefined
    throw Object.assign(
      new Error(typeof err?.message === 'string' ? err.message : `Request failed (${res.status}).`),
      { code: typeof err?.code === 'string' ? err.code : 'internal', status: res.status },
    )
  }
  if (body === null || typeof body !== 'object') {
    throw Object.assign(new Error('Invalid response from Host.'), { code: 'internal', status: res.status })
  }
  return body as T
}

/** Build the session-scoped `RepositoryConfigApi` backed by `/api/iceberg.repository-*`. */
export function createIcebergRepoApi(sessionId: string, customFetch?: TransportFetch): RepositoryConfigApi {
  const query = (extra?: Record<string, string>) => `?${new URLSearchParams({ sessionId, ...extra }).toString()}`
  return {
    getConfig: signal => requestJson<RepositoriesConfigDescription>(`${REPO_CONFIG_ROUTE}${query()}`, { method: 'GET', signal }, customFetch),
    previewRule: (path, kind, signal) => requestJson<RepositoryPreviewAnswer>(`${REPO_PREVIEW_ROUTE}${query({ path, kind })}`, { method: 'GET', signal }, customFetch),
    scanUnlisted: signal => requestJson<UnlistedScanResult>(`${REPO_SCAN_ROUTE}${query()}`, { method: 'GET', signal }, customFetch),
    saveConfig: (revision, rules: SaveRepositoriesPayload) => requestJson<RepositoriesConfigDescription>(REPO_CONFIG_ROUTE, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ sessionId, revision, ...rules }),
    }, customFetch),
  }
}
