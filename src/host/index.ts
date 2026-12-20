/**
 * Host half of `@miorin/dsh-iceberg` ("Tip of the iceberg").
 *
 * Registers authenticated `/api/iceberg.snapshot` and `/api/iceberg.refresh` routes backed
 * by `@miorin/tokei-napi`, observes `session/event` mutations for incremental refreshes, and
 * cancels in-flight scans when the plugin unloads.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type {} from '@deepseek-ai/dsh-fs'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import { createIcebergRoutes, createIcebergService } from '../lib/workspace-service.js'

export const inject = ['connection', 'sessions', 'fs']

interface OptionalWorkingDirectoryService {
  get(session: Session): string | undefined
}

export interface IcebergHostConfig {
  readonly enabled: boolean
}

export function normalizeConfig(raw: unknown): IcebergHostConfig {
  const enabled = !(raw !== null && typeof raw === 'object' && 'enabled' in raw && raw.enabled === false)
  return { enabled }
}

export function apply(ctx: Context, config?: unknown): void {
  if (!normalizeConfig(config).enabled) return

  const lifetime = new AbortController()
  const service = createIcebergService({
    sessions: {
      getCwd(sessionId) {
        const session = ctx.sessions.get(sessionId as SessionId)
        if (session === undefined) return { found: false }
        const wd = ctx.get('workingDirectory') as OptionalWorkingDirectoryService | undefined
        const cwd = wd?.get(session) ?? session.header?.cwd
        return { found: true, cwd: typeof cwd === 'string' && cwd !== '' ? cwd : undefined }
      },
    },
    signal: lifetime.signal,
    warn: message => ctx.logger?.warn?.(`dsh-iceberg: ${message}`),
  })

  ctx.effect(() => () => {
    lifetime.abort()
    service.dispose()
  }, 'dsh-iceberg: scan cache lifetime')

  ctx.effect(() => ctx.on('session/event', (session: Session, event: SessionEvent) => {
    const wd = ctx.get('workingDirectory') as OptionalWorkingDirectoryService | undefined
    const cwd = wd?.get(session) ?? session.header?.cwd
    service.observeEvent(
      typeof cwd === 'string' && cwd !== '' ? cwd : undefined,
      event as unknown as { readonly type?: string; readonly data?: Record<string, unknown> },
    )
  }), 'dsh-iceberg: incremental mutation tracking')

  for (const route of createIcebergRoutes(service)) {
    ctx.effect(
      () => ctx.connection.fetch.register({ ...route }),
      `dsh-iceberg: ${route.path}`,
    )
  }
}
