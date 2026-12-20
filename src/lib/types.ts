/** Shared types for `@miorin/dsh-iceberg` Host and Client modules. */

/** View sort option controlling how sibling directories and files are ordered. */
export type SortMode = 'code-mixed' | 'code-dirs-first' | 'name'

/** Semantic file role used to avoid tests, docs, or lockfiles distorting source metrics. */
export type FacetId = 'source' | 'test' | 'config' | 'doc' | 'lock'

/** Embedded language block breakdown inside a host file (for example fenced JSON in Markdown). */
export interface EmbeddedBlobStat {
  readonly language: string
  readonly code: number
  readonly comments: number
  readonly blanks: number
}

/** Flat per-file statistics returned by `@miorin/tokei-napi`. */
export interface FileCodeStat {
  readonly path: string
  readonly language: string
  readonly code: number
  readonly comments: number
  readonly blanks: number
  readonly blobs: readonly EmbeddedBlobStat[]
  readonly mtimeMs: number
  readonly sizeBytes: number
}

/** Snapshot payload returned by `/api/iceberg.snapshot` and `/api/iceberg.refresh`. */
export type IcebergApiResponse =
  | {
    readonly ok: true
    readonly status: 'ready'
    readonly root: string
    readonly files: readonly FileCodeStat[]
    readonly durationMs: number
    readonly truncated: boolean
    readonly skippedUnrecognized: number
    readonly scannedAt: number
    readonly incremental: boolean
  }
  | {
    readonly ok: true
    readonly status: 'no-workspace'
  }
  | {
    readonly ok: false
    readonly error: 'missing-session' | 'unknown-session' | 'native-unavailable' | 'scan-failed' | 'aborted'
    readonly detail?: string
  }

/** Browser-persisted preferences edited from plugin settings (`plugins.bundle.config`). */
export interface IcebergPreferences {
  readonly defaultSort: SortMode
  readonly includeTests: boolean
  readonly includeDocs: boolean
  readonly includeLocks: boolean
  readonly showFilesHeaderAction: boolean
}

export const DEFAULT_PREFERENCES: IcebergPreferences = {
  defaultSort: 'code-mixed',
  includeTests: false,
  includeDocs: false,
  includeLocks: false,
  showFilesHeaderAction: true,
}

export const SORT_MODES: readonly SortMode[] = ['code-mixed', 'code-dirs-first', 'name']
export const FACET_IDS: readonly FacetId[] = ['source', 'test', 'config', 'doc', 'lock']
export const SNAPSHOT_ROUTE = '/api/iceberg.snapshot'
export const REFRESH_ROUTE = '/api/iceberg.refresh'
