/**
 * Bundled Host bridge re-exporting `@miorin/workspace-repositories` core and Node
 * helpers so `lib/workspace-service.js` and `index.js` share one self-contained instance.
 */
export * from '@miorin/workspace-repositories/core'
export * from '@miorin/workspace-repositories/node'
