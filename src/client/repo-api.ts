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

async function decodeJson<T>(response: Response): Promise<T> {
  let body: unknown = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  if (!response.ok) {
    const errObj = (body !== null && typeof body === 'object' && 'error' in body)
      ? (body as { error?: { code?: unknown; message?: unknown } }).error
      : undefined
    const code = typeof errObj?.code === 'string' ? errObj.code : 'internal'
    const message = typeof errObj?.message === 'string' ? errObj.message : `Request failed (${response.status}).`
    throw Object.assign(new Error(message), { code, status: response.status })
  }
  if (body === null || typeof body !== 'object') {
    throw Object.assign(new Error('Invalid response from Host.'), { code: 'internal', status: response.status })
  }
  return body as T
}

/** Build the session-scoped `RepositoryConfigApi` backed by `/api/iceberg.repository-*`. */
export function createIcebergRepoApi(sessionId: string, customFetch?: TransportFetch): RepositoryConfigApi {
  const qs = (params: Record<string, string>) => {
    const search = new URLSearchParams({ sessionId, ...params })
    return `?${search.toString()}`
  }

  return {
    async getConfig(signal) {
      const fetchFn = resolveFetch(customFetch)
      const res = await fetchFn(`${REPO_CONFIG_ROUTE}${qs({})}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      })
      return decodeJson<RepositoriesConfigDescription>(res)
    },

    async previewRule(path, kind, signal) {
      const fetchFn = resolveFetch(customFetch)
      const res = await fetchFn(`${REPO_PREVIEW_ROUTE}${qs({ path, kind })}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      })
      return decodeJson<RepositoryPreviewAnswer>(res)
    },

    async scanUnlisted(signal) {
      const fetchFn = resolveFetch(customFetch)
      const res = await fetchFn(`${REPO_SCAN_ROUTE}${qs({})}`, {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
        signal,
      })
      return decodeJson<UnlistedScanResult>(res)
    },

    async saveConfig(revision, rules: SaveRepositoriesPayload) {
      const fetchFn = resolveFetch(customFetch)
      const res = await fetchFn(REPO_CONFIG_ROUTE, {
        method: 'POST',
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ sessionId, revision, ...rules }),
      })
      return decodeJson<RepositoriesConfigDescription>(res)
    },
  }
}
