/** Shared types for `@miorin/dsh-iceberg` Host and Client modules. */

import type { EmbeddedBlobStat, FileCodeStat } from '@miorin/tokei-napi'
import type { DiscoveryTruncation, RepositorySource } from './workspace-repositories.js'

export type { EmbeddedBlobStat, FileCodeStat }

/** View sort option controlling how sibling directories and files are ordered. */
export type SortMode = 'code-mixed' | 'code-dirs-first' | 'name'

/** Semantic file role used to avoid tests, docs, or lockfiles distorting source metrics. */
export type FacetId = 'source' | 'test' | 'config' | 'doc' | 'lock'

/** Discovered repository metadata forwarded to the shared `<RepositoryConfigDialog>`. */
export interface IcebergDiscoveredRepo {
  readonly path: string
  readonly name: string
  readonly enclosing: boolean
  readonly availableVcs: readonly string[]
  readonly sources: readonly RepositorySource[]
  readonly linkedWorktree?: boolean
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
    readonly repositories?: readonly IcebergDiscoveredRepo[]
    readonly repositoriesTruncation?: DiscoveryTruncation | null
    readonly nestedRepoCount?: number
    readonly unlistedHint?: readonly string[]
    readonly configRevision?: string
    readonly configError?: string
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

/** Shared defaults for a newly opened panel. */
export interface ViewDefaults {
  readonly defaultSort: SortMode
  readonly includeTests: boolean
  readonly includeDocs: boolean
  readonly includeLocks: boolean
}

export interface IcebergPreferences extends ViewDefaults {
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
export const SNAPSHOT_ROUTE = '/api/iceberg.snapshot'
export const REFRESH_ROUTE = '/api/iceberg.refresh'
export const REPO_CONFIG_ROUTE = '/api/iceberg.repository-config'
export const REPO_PREVIEW_ROUTE = '/api/iceberg.repository-preview'
export const REPO_SCAN_ROUTE = '/api/iceberg.repository-scan'
