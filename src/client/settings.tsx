/** Plugin detail settings panel (`plugins.bundle.config`) built with `@miorin/dsh-plugin-knobs-ui`. */
import { useState, useSyncExternalStore } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { KnobRow, KnobsPanel, knobsFeedbackKey, knobsFeedbackTone, useKnobSave } from '@miorin/dsh-plugin-knobs-ui'
import type { KnobFeedback } from '@miorin/dsh-plugin-knobs-ui'
import type { IcebergPreferences, SortMode, ViewDefaults } from '../lib/types.js'
import type { IcebergLocaleKey, IcebergTranslate } from './locale.js'
import type { PreferencesStore } from './preferences.js'

export const PACKAGE_NAME = '@miorin/dsh-iceberg'

type BooleanPrefKey = Exclude<keyof IcebergPreferences, 'defaultSort'>

const BOOLEAN_KNOBS: readonly {
  readonly field: BooleanPrefKey
  readonly titleKey: IcebergLocaleKey
  readonly descKey: IcebergLocaleKey
}[] = [
  { field: 'includeTests', titleKey: 'settings.includeTests', descKey: 'settings.includeTestsDesc' },
  { field: 'includeDocs', titleKey: 'settings.includeDocs', descKey: 'settings.includeDocsDesc' },
  { field: 'includeLocks', titleKey: 'settings.includeLocks', descKey: 'settings.includeLocksDesc' },
  { field: 'showFilesHeaderAction', titleKey: 'settings.showFilesAction', descKey: 'settings.showFilesActionDesc' },
]

export interface IcebergDetailSettingsProps {
  readonly view: 'summary' | 'page'
  readonly preferences: PreferencesStore
  readonly t: IcebergTranslate
}

export function IcebergDetailSettings({ view, preferences, t }: IcebergDetailSettingsProps) {
  const { local, profile, form } = preferences
  const prefs = useSyncExternalStore(profile.subscribe, profile.getSnapshot)
  const showFilesHeaderAction = useSyncExternalStore(local.subscribe, local.getSnapshot)
  const status = useSyncExternalStore(fn => form.subscribe(fn), () => form.getSnapshot().status)
  const [save, setSave] = useState<{ kind: 'saving' | 'failed', field: keyof ViewDefaults }>()
  const localSave = useKnobSave<boolean>(async value => local.set(value))
  const blocked = !profile.isWritable() || save?.kind === 'saving'

  async function commit<K extends keyof ViewDefaults>(field: K, value: ViewDefaults[K]) {
    if (blocked) return
    setSave({ kind: 'saving', field })
    const ok = await profile.set(field, value)
    setSave(ok ? undefined : { kind: 'failed', field })
  }

  if (view !== 'page') return null

  const feedbackFor = (field: keyof IcebergPreferences): KnobFeedback | undefined => {
    const shared = field !== 'showFilesHeaderAction'
    const key = knobsFeedbackKey({
      status: shared ? (status === 'unavailable' || profile.isReady() ? status : 'loading') : 'ready',
      writable: !shared || profile.isWritable(),
      saving: shared ? save?.kind === 'saving' && field === save.field : localSave.pending !== undefined,
      failed: shared ? save?.kind === 'failed' && field === save.field : localSave.failed,
    })
    return key === undefined ? undefined : { text: t(key), tone: knobsFeedbackTone(key) }
  }

  return (
    <KnobsPanel scope={PACKAGE_NAME} heading={t('settings.heading')} data-iceberg-settings>
      <KnobRow
        title={t('settings.defaultSort')}
        description={t('settings.defaultSortDesc')}
        wrap="wide"
        feedback={feedbackFor('defaultSort')}
        control={(
          <SegmentedControl<SortMode>
            id="dsh-iceberg-default-sort"
            label={t('settings.defaultSort')}
            value={prefs.defaultSort}
            options={[
              { value: 'code-mixed', label: t('sort.mixedShort') },
              { value: 'code-dirs-first', label: t('sort.dirsFirstShort') },
              { value: 'name', label: t('sort.nameShort') },
            ]}
            disabled={blocked}
            onChange={value => { void commit('defaultSort', value) }}
          />
        )}
      />
      {BOOLEAN_KNOBS.map(({ field, titleKey, descKey }) => {
        const shared = field !== 'showFilesHeaderAction'
        const checked = shared ? prefs[field] : showFilesHeaderAction
        const disabled = shared ? blocked : localSave.pending !== undefined
        const toggle = (value: boolean) => {
          if (disabled) return
          if (shared) void commit(field, value)
          else void localSave.commit(value)
        }
        return <KnobRow
          key={field}
          title={t(titleKey)}
          description={shared ? t(descKey) : `${t(descKey)} ${t('localOnly')}`}
          onTitleClick={disabled ? undefined : () => toggle(!checked)}
          feedback={feedbackFor(field)}
          control={<Switch checked={checked} disabled={disabled} label={t(titleKey)} onChange={toggle} />}
        />
      })}
    </KnobsPanel>
  )
}
