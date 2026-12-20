/** Plugin detail settings panel (`plugins.bundle.config`) built with `@miorin/dsh-plugin-knobs-ui`. */
import { useState, useSyncExternalStore } from 'react'
import { SegmentedControl, Switch } from '@deepseek-ai/dsh-client-ui-primitives'
import { KnobRow, KnobsPanel, knobsFeedbackKey, knobsFeedbackTone } from '@miorin/dsh-plugin-knobs-ui'
import type { KnobFeedback } from '@miorin/dsh-plugin-knobs-ui'
import type { IcebergPreferences, SortMode } from '../lib/types.js'
import type { IcebergTranslate } from './locale.js'
import type { PreferencesStore } from './preferences.js'

export const PACKAGE_NAME = '@miorin/dsh-iceberg'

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
            onChange={value => { applyPatch('defaultSort', { defaultSort: value }) }}
          />
        )}
      />
      <KnobRow
        title={t('settings.includeTests')}
        description={t('settings.includeTestsDesc')}
        onTitleClick={() => { applyPatch('includeTests', { includeTests: !prefs.includeTests }) }}
        feedback={feedbackFor('includeTests')}
        control={(
          <Switch
            checked={prefs.includeTests}
            label={t('settings.includeTests')}
            onChange={next => { applyPatch('includeTests', { includeTests: next }) }}
          />
        )}
      />
      <KnobRow
        title={t('settings.includeDocs')}
        description={t('settings.includeDocsDesc')}
        onTitleClick={() => { applyPatch('includeDocs', { includeDocs: !prefs.includeDocs }) }}
        feedback={feedbackFor('includeDocs')}
        control={(
          <Switch
            checked={prefs.includeDocs}
            label={t('settings.includeDocs')}
            onChange={next => { applyPatch('includeDocs', { includeDocs: next }) }}
          />
        )}
      />
      <KnobRow
        title={t('settings.includeLocks')}
        description={t('settings.includeLocksDesc')}
        onTitleClick={() => { applyPatch('includeLocks', { includeLocks: !prefs.includeLocks }) }}
        feedback={feedbackFor('includeLocks')}
        control={(
          <Switch
            checked={prefs.includeLocks}
            label={t('settings.includeLocks')}
            onChange={next => { applyPatch('includeLocks', { includeLocks: next }) }}
          />
        )}
      />
      <KnobRow
        title={t('settings.showFilesAction')}
        description={t('settings.showFilesActionDesc')}
        onTitleClick={() => { applyPatch('showFilesHeaderAction', { showFilesHeaderAction: !prefs.showFilesHeaderAction }) }}
        feedback={feedbackFor('showFilesHeaderAction')}
        control={(
          <Switch
            checked={prefs.showFilesHeaderAction}
            label={t('settings.showFilesAction')}
            onChange={next => { applyPatch('showFilesHeaderAction', { showFilesHeaderAction: next }) }}
          />
        )}
      />
    </KnobsPanel>
  )
}
