/** Plugin detail settings panel (`plugins.bundle.config`) built with `@miorin/dsh-plugin-knobs-ui`. */
import { useState, useSyncExternalStore } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { KnobRow, KnobsPanel, knobsFeedbackKey, knobsFeedbackTone } from '@miorin/dsh-plugin-knobs-ui'
import type { KnobFeedback } from '@miorin/dsh-plugin-knobs-ui'
import type { IcebergPreferences, SortMode } from '../lib/types.js'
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
  const prefs = useSyncExternalStore(preferences.subscribe, preferences.getSnapshot)
  const [failedKey, setFailedKey] = useState<keyof IcebergPreferences | null>(null)

  if (view !== 'page') return null

  const applyPatch = (field: keyof IcebergPreferences, patch: Partial<IcebergPreferences>) => {
    const ok = preferences.update(patch)
    setFailedKey(ok ? null : field)
  }

  const feedbackFor = (field: keyof IcebergPreferences): KnobFeedback | undefined => {
    const key = knobsFeedbackKey({
      status: 'ready',
      writable: true,
      saving: false,
      failed: failedKey === field,
    })
    return key === undefined ? undefined : { text: t(key), tone: knobsFeedbackTone(key) }
  }

  return (
    <KnobsPanel scope={PACKAGE_NAME} heading={t('settings.heading')} note={t('localOnly')} data-iceberg-settings>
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
            onChange={value => { applyPatch('defaultSort', { defaultSort: value }) }}
          />
        )}
      />
      {BOOLEAN_KNOBS.map(({ field, titleKey, descKey }) => (
        <KnobRow
          key={field}
          title={t(titleKey)}
          description={t(descKey)}
          onTitleClick={() => { applyPatch(field, { [field]: !prefs[field] }) }}
          feedback={feedbackFor(field)}
          control={(
            <Switch
              checked={prefs[field]}
              label={t(titleKey)}
              onChange={next => { applyPatch(field, { [field]: next }) }}
            />
          )}
        />
      ))}
    </KnobsPanel>
  )
}
