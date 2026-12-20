/** Browser-local preferences store for `@miorin/dsh-iceberg`. */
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

export function createPreferencesStore(storage?: Pick<Storage, 'getItem' | 'setItem'>): PreferencesStore {
  const resolveStorage = (): Pick<Storage, 'getItem' | 'setItem'> | undefined => {
    if (storage !== undefined) return storage
    try {
      return typeof window !== 'undefined' ? window.localStorage : undefined
    } catch {
      return undefined
    }
  }

  let current = (() => {
    try {
      const raw = resolveStorage()?.getItem(PREFERENCES_STORAGE_KEY)
      return raw ? normalizePreferences(JSON.parse(raw)) : DEFAULT_PREFERENCES
    } catch {
      return DEFAULT_PREFERENCES
    }
  })()

  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of listeners) listener()
  }

  return {
    getSnapshot() {
      return current
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    update(patch) {
      const next = normalizePreferences({ ...current, ...patch })
      try {
        const target = resolveStorage()
        if (target === undefined) return false
        target.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(next))
        current = next
        emit()
        return true
      } catch {
        return false
      }
    },
  }
}
