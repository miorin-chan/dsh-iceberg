/** Browser-local preferences store for `@miorin/dsh-iceberg`. */
import { createJsonPreferencesStore, type PreferenceStorageLike } from '@miorin/dsh-client-preferences/storage'
import { DEFAULT_PREFERENCES, SORT_MODES, type IcebergPreferences, type SortMode } from '../lib/types.js'

export const PREFERENCES_STORAGE_KEY = 'dsh.iceberg.preferences.v1'

function isSortMode(value: unknown): value is SortMode {
  return typeof value === 'string' && (SORT_MODES as readonly string[]).includes(value)
}

export function normalizePreferences(raw: unknown): IcebergPreferences {
  if (raw === null || typeof raw !== 'object') return DEFAULT_PREFERENCES
  const obj = raw as Record<string, unknown>
  return {
    defaultSort: isSortMode(obj.defaultSort) ? obj.defaultSort : DEFAULT_PREFERENCES.defaultSort,
    includeTests: typeof obj.includeTests === 'boolean' ? obj.includeTests : DEFAULT_PREFERENCES.includeTests,
    includeDocs: typeof obj.includeDocs === 'boolean' ? obj.includeDocs : DEFAULT_PREFERENCES.includeDocs,
    includeLocks: typeof obj.includeLocks === 'boolean' ? obj.includeLocks : DEFAULT_PREFERENCES.includeLocks,
    showFilesHeaderAction: typeof obj.showFilesHeaderAction === 'boolean'
      ? obj.showFilesHeaderAction
      : DEFAULT_PREFERENCES.showFilesHeaderAction,
  }
}

export interface PreferencesStore {
  getSnapshot(): IcebergPreferences
  subscribe(listener: () => void): () => void
  update(patch: Partial<IcebergPreferences>): boolean
}

export function createPreferencesStore(storage?: PreferenceStorageLike): PreferencesStore {
  const store = createJsonPreferencesStore<IcebergPreferences>({
    key: PREFERENCES_STORAGE_KEY,
    normalize: normalizePreferences,
    storage,
    onWriteFailure: 'keep',
    listenStorage: false,
  })
  return {
    getSnapshot: store.getSnapshot,
    subscribe: store.subscribe,
    update: store.update,
  }
}
