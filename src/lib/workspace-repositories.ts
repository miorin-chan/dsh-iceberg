/**
 * Bundled Host bridge re-exporting `@miorin/workspace-repositories` core and Node
 * helpers so `lib/workspace-service.js` and `index.js` share one self-contained instance.
 */

export {
  DIRECTORY_CHECK_MAX,
  parseDiscoveryTruncation,
  parseRepositoryLimit,
  REPOSITORY_CONFIG_PATH_MAX,
  REPOSITORY_LIMIT_DEFAULT,
  RepositoryConfigError,
} from '@miorin/workspace-repositories/core'
export type {
  ConfigBackendEntry,
  ConfigPathEntry,
  DiscoveredWorkspaceRepository,
  DiscoveryTruncation,
  PreviewRepository,
  RepositoriesConfigDescription,
  RepositoriesRules,
  RepositoryLimit,
  RepositoryPreviewAnswer,
  RepositorySource,
  SaveRepositoriesPayload,
  UnlistedDirectoryGroup,
  UnlistedHint,
  UnlistedRoot,
  UnlistedScanResult,
  WorkspaceRepositoryListing,
} from '@miorin/workspace-repositories/core'
export {
  createNodeFileSystem,
  describeRepositoriesConfig,
  discoverWorkspaceRepositories,
  isPathWithin,
  loadRepositoriesConfig,
  previewRepositoryRule,
  probeUnlistedHint,
  requireCwdTarget,
  sameRepoPath,
  saveRepositoriesConfig,
  scanUnlistedRepositories,
} from '@miorin/workspace-repositories/node'
export type {
  SaveRepositoriesBody,
  WorkspaceFileSystem,
  WorkspaceFsTarget,
} from '@miorin/workspace-repositories/node'
