/**
 * Host half of `@miorin/dsh-iceberg` ("Tip of the iceberg").
 *
 * Registers authenticated `/api/iceberg.*` routes backed by `@miorin/tokei-napi`
 * and `@miorin/workspace-repositories`, observes `session/event` mutations for
 * incremental refreshes, and cancels in-flight scans when the plugin unloads.
 */
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-connection'
import type { FsWriteIntent } from '@deepseek-ai/dsh-fs'
import type { Session, SessionEvent, SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-workspace-changes'
import type {} from '@deepseek-ai/dsh-settings'
import z from '@deepseek-ai/schemastery'
import { registerFetchRoutes } from '@miorin/dsh-http-bridge/host'
import { DEFAULT_PREFERENCES, SORT_MODES } from '../lib/types.js'
import type { WorkspaceFileSystem } from '../lib/workspace-repositories.js'
import { createIcebergRoutes, createIcebergService } from '../lib/workspace-service.js'

export const inject = ['connection', 'sessions', 'fs'] satisfies (keyof Context)[]

export const Config = z.object({
  enabled: z.boolean().default(true),
  defaultSort: z.union(SORT_MODES.map(mode => z.const(mode))).default(DEFAULT_PREFERENCES.defaultSort).volatile(),
  includeTests: z.boolean().default(DEFAULT_PREFERENCES.includeTests).volatile(),
  includeDocs: z.boolean().default(DEFAULT_PREFERENCES.includeDocs).volatile(),
  includeLocks: z.boolean().default(DEFAULT_PREFERENCES.includeLocks).volatile(),
})

type PluginContext = Pick<Context, (typeof inject)[number] | 'effect' | 'fiber' | 'get' | 'inject' | 'logger' | 'on'>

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

function resolveSessionCwd(ctx: Pick<Context, 'get'>, session: Session): string | undefined {
  const wd = ctx.get('workingDirectory') as OptionalWorkingDirectoryService | undefined
  const cwd = wd?.get(session) ?? session.header?.cwd
  return typeof cwd === 'string' && cwd !== '' ? cwd : undefined
}

function adaptDshFileSystem(fs: Context['fs'] | undefined): WorkspaceFileSystem | undefined {
  if (fs === undefined) return undefined
  return {
    resolve: (path, opts) => fs.resolve(path, opts),
    processPath: target => fs.processPath(target as Parameters<typeof fs.processPath>[0]),
    contains: (parent, child) => fs.contains(parent as Parameters<typeof fs.contains>[0], child as Parameters<typeof fs.contains>[1]),
    stat: (target, signal) => fs.stat(target as Parameters<typeof fs.stat>[0], signal),
    lstat: (path, opts, signal) => fs.lstat(path, opts, signal),
    readBytes: (target, signal, maxBytes) => fs.readBytes(target as Parameters<typeof fs.readBytes>[0], signal, maxBytes),
    listDir: (target, signal) => fs.listDir(target as Parameters<typeof fs.listDir>[0], signal),
    writeText: (target, content, expected, signal, { mode, workspaceRoot, scope }) => fs.writeText(
      target as Parameters<typeof fs.writeText>[0],
      content,
      { createMode: 0o644, ...(expected ? { expected: expected as FsWriteIntent } : {}) },
      signal,
      { mode, workspaceRoot, sessionId: scope as SessionId | undefined },
    ),
  }
}

export function apply(ctx: PluginContext, config?: unknown): void {
  ctx.inject(['settings'], (scope: Pick<Context, 'settings' | 'effect'>) => {
    scope.effect(() => scope.settings.configure({ auto: false }, ctx.fiber))
  })

  if (!normalizeConfig(config).enabled) return

  const service = createIcebergService({
    fs: adaptDshFileSystem(ctx.fs),
    sessions: {
      getCwd(sessionId) {
        const session = ctx.sessions.get(sessionId as SessionId)
        if (session === undefined) return { found: false }
        return { found: true, cwd: resolveSessionCwd(ctx, session) }
      },
    },
    warn: message => ctx.logger?.warn?.(`dsh-iceberg: ${message}`),
  })

  ctx.effect(() => () => { service.dispose() }, 'dsh-iceberg: scan cache lifetime')

  ctx.effect(() => ctx.on('session/event', (session: Session, event: SessionEvent) => {
    const cwd = resolveSessionCwd(ctx, session)
    if (event.type === 'workspace/changes') {
      // The recorder stores the summary immediately after session.append returns.
      const changes = ctx.get('workspaceChanges')
      queueMicrotask(() => service.observeEvent(cwd, event, changes?.summary(session.id, event.seq)))
    } else {
      service.observeEvent(cwd, event)
    }
  }), 'dsh-iceberg: incremental mutation tracking')

  registerFetchRoutes(
    ctx,
    createIcebergRoutes(service).map(route => ({
      path: route.path,
      methods: route.methods,
      requestBody: route.requestBody,
      handle: request => route.fetch(request),
    })),
    { description: 'dsh-iceberg: authenticated routes' },
  )
}
