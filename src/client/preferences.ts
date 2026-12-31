import type { ConfigForm } from '@deepseek-ai/dsh-client-ui-settings/client'
import { createProfilePreferences, type ProfileField } from '@miorin/dsh-client-preferences/profile'
import { booleanPreferenceCodec, createPreferenceField, resolveLocalStorage } from '@miorin/dsh-client-preferences/storage'
import { DEFAULT_PREFERENCES, SORT_MODES, type ViewDefaults, type SortMode } from '../lib/types.js'

const STORAGE_KEY = 'dsh.iceberg.preferences.v1'

function isSortMode(value: unknown): value is SortMode {
  return typeof value === 'string' && (SORT_MODES as readonly string[]).includes(value)
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}

function readRecord(): Record<string, unknown> {
  const raw = resolveLocalStorage()?.getItem(STORAGE_KEY)
  if (raw == null) return {}
  const data: unknown = JSON.parse(raw)
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new TypeError('Expected a preferences object')
  return data as Record<string, unknown>
}

function field<K extends keyof ViewDefaults>(
  key: K, validate: ProfileField<ViewDefaults[K]>['validate'],
): ProfileField<ViewDefaults[K]> {
  return {
    defaultValue: DEFAULT_PREFERENCES[key],
    validate,
    readLegacy() {
      const value = readRecord()[key]
      return validate(value) ? value : undefined
    },
    clearLegacy(value) {
      const record = readRecord()
      if (record[key] !== value) return
      delete record[key]
      resolveLocalStorage()?.setItem(STORAGE_KEY, JSON.stringify(record))
    },
  }
}

export type PreferencesStore = ReturnType<typeof createPreferencesStore>

export function createPreferencesStore(form: ConfigForm<ViewDefaults>) {
  const profile = createProfilePreferences<ViewDefaults>(form, {
    defaultSort: field('defaultSort', isSortMode),
    includeTests: field('includeTests', isBoolean),
    includeDocs: field('includeDocs', isBoolean),
    includeLocks: field('includeLocks', isBoolean),
  })
  // Read the latest record on every local edit so a stale snapshot cannot restore migrated fields.
  const local = createPreferenceField({
    key: STORAGE_KEY,
    codec: booleanPreferenceCodec(DEFAULT_PREFERENCES.showFilesHeaderAction),
    listenStorage: false,
    storage: {
      getItem() {
        const value = readRecord().showFilesHeaderAction
        return isBoolean(value) ? String(value) : null
      },
      setItem(key, value) {
        const storage = resolveLocalStorage()
        if (!storage) throw new Error('Browser storage unavailable')
        storage.setItem(key, JSON.stringify({ ...readRecord(), showFilesHeaderAction: value === 'true' }))
      },
    },
  })
  return {
    local, profile, form,
    dispose() {
      profile.dispose()
      local.dispose()
    },
  }
}
