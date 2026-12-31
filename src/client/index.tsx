/**
 * Browser half of `@miorin/dsh-iceberg` ("Tip of the iceberg").
 *
 * Registers the right-sidebar `iceberg` tab (isomorphic code-volume file tree), its tab chip,
 * its guide card (right after native Files), the native Files tab header action button
 * (`sidebar.right.tab.files.actions`), and the `plugins.bundle.config` settings panel.
 */
import { useEffect, useState, useSyncExternalStore } from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { SessionSnapshot } from '@deepseek-ai/dsh-api-session-controller/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type { SidebarRightTabDefinition } from '@deepseek-ai/dsh-client-ui-sidebar-right/client'
import type { PropsRuntime, SessionStandardProps } from '@deepseek-ai/dsh-client-ui-slots'
import {
  Button,
  Input,
  SegmentedControl,
  StateDot,
  Tooltip,
} from '@deepseek-ai/dsh-client-ui-primitives'
import {
  provideWorkspaceRepositoryPrimitives,
  workspaceRepositoriesStyles,
} from '@miorin/workspace-repositories/react'
import { mountPluginStyle } from '@miorin/dsh-client-micro-ui/style'
import { sumActiveCode } from '../lib/facets.js'
import { formatCompactCount } from '../lib/tree.js'
import type { ViewDefaults } from '../lib/types.js'
import { createSnapshotClientStore } from './client-store.js'
import { IcebergIcon } from './icons.js'
import { IcebergPanel, type ContextMenuTriggerLike } from './IcebergPanel.js'
import { ICEBERG_DICTIONARIES, type IcebergLocaleKey } from './locale.js'
import { createPreferencesStore } from './preferences.js'
import { IcebergDetailSettings, PACKAGE_NAME } from './settings.js'
import { icebergCss } from './styles.js'

const NS = 'iceberg'
const TAB_ID = 'dsh-iceberg'
const TAB_KIND = 'iceberg'
const GUIDE_ID = 'iceberg-code-stats'
const GUIDE_ORDER = 15
const FILES_ACTION_ID = 'dsh-iceberg'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    [NS]: IcebergLocaleKey
  }
  interface SlotMap {
    /** Native Files page header action list exposed by `@deepseek-ai/dsh-client-ui-sidebar-files`. */
    'sidebar.right.tab.files.actions': {
      kind: 'list'
      scope: 'session'
      owner: {
        readonly absolutePath: string
      }
    }
  }
}

declare module '@deepseek-ai/dsh-client-ui-sidebar-right/client' {
  interface SidebarRightTabParamsMap {
    iceberg: {
      readonly path?: string
    }
  }
}

export const inject = ['slots', 'locale', 'sidebarRightTabs', 'sidebarRight', 'configForms'] satisfies (keyof Context)[]

type PluginContext = Pick<Context, (typeof inject)[number] | 'effect'>

type TabBodyProps = PropsRuntime<'sidebar.right.pane.tab'>
type TabTitleProps = PropsRuntime<'sidebar.right.pane.tab.title'>
type FilesActionProps = PropsRuntime<'sidebar.right.tab.files.actions'>
type BundleConfigProps = PropsRuntime<'plugins.bundle.config'>

export function apply(ctx: PluginContext): void {
  const { slots, locale, sidebarRightTabs, sidebarRight } = ctx
  ctx.effect(() => locale.register(NS, ICEBERG_DICTIONARIES), 'dsh-iceberg: dictionaries')
  const t = locale.bind(NS)

  ctx.effect(() => {
    provideWorkspaceRepositoryPrimitives({ Button, Input, SegmentedControl, StateDot, Tooltip })
    return () => { provideWorkspaceRepositoryPrimitives(null) }
  }, 'dsh-iceberg: workspace-repositories primitives')

  ctx.effect(() => {
    const doc = globalThis.document
    return mountPluginStyle(
      'dsh-iceberg',
      `${icebergCss}\n${workspaceRepositoriesStyles('--dsw')}`,
      { doc, attributes: { 'data-dsh-iceberg-styles': '' } },
    )
  }, 'dsh-iceberg: styles')

  function useActiveLocale(): string | undefined {
    const read = () => (typeof locale.getLocale === 'function' ? locale.getLocale().active : undefined)
    const [active, setActive] = useState<string | undefined>(read)
    useEffect(() => {
      if (typeof locale.subscribe !== 'function') return undefined
      return locale.subscribe(() => { setActive(read()) })
    }, [])
    return active
  }

  const preferences = createPreferencesStore(ctx.configForms.get<ViewDefaults>(TAB_ID))
  ctx.effect(() => () => preferences.dispose(), 'dsh-iceberg: preferences')
  const snapshots = createSnapshotClientStore()
  ctx.effect(() => () => { snapshots.dispose() }, 'dsh-iceberg: snapshot store')

  function useWorkspaceDirectory(props: SessionStandardProps) {
    const cwd = props.useSession((session: SessionSnapshot) => session.cwd)
    return props.useProjection('workingDirectory') ?? cwd
  }

  function useActiveCodeTotal(props: SessionStandardProps) {
    const { sessionId } = props
    const cwd = useWorkspaceDirectory(props)
    const state = useSyncExternalStore(
      listener => snapshots.subscribe(sessionId, listener),
      () => snapshots.get(sessionId, cwd),
    )
    const { profile } = preferences
    const prefs = useSyncExternalStore(profile.subscribe, profile.getSnapshot)
    return 'data' in state && state.data ? sumActiveCode(state.data.files, prefs) : undefined
  }

  function IcebergTabBody(props: TabBodyProps) {
    const info = props.useTabInfo()
    const cwd = useWorkspaceDirectory(props)
    const activeLocale = useActiveLocale()
    const revealPath = (info.tab.navigation?.params as { readonly path?: string } | undefined)?.path
    const contextMenu = typeof props.useContextMenu === 'function'
      ? (props.useContextMenu() as unknown as ContextMenuTriggerLike)
      : undefined
    return (
      <IcebergPanel
        key={JSON.stringify([props.sessionId, cwd])}
        sessionId={props.sessionId}
        cwd={cwd}
        isFloating={info.panel?.isFloating === true}
        paneId={info.panel?.id}
        revealPath={revealPath}
        bindCommands={commands => info.tab.actions.bindCommands(commands)}
        openResource={(address, options) => info.tab.actions.openResource(address, options)}
        contextMenu={contextMenu}
        snapshots={snapshots}
        preferences={preferences}
        locale={activeLocale}
        t={t}
      />
    )
  }

  function IcebergTabTitle(props: TabTitleProps) {
    const codeTotal = useActiveCodeTotal(props)
    const compact = codeTotal !== undefined ? formatCompactCount(codeTotal) : undefined
    return (
      <span className="dsh-iceberg-tab-title" data-has-count={compact !== undefined || undefined}>
        <span className="dsh-iceberg-tab-icon"><IcebergIcon size={16} /></span>
        <span className="dsh-iceberg-tab-label">{t('tab.title')}</span>
        {compact !== undefined && <span className="dsh-iceberg-tab-count">{compact}</span>}
      </span>
    )
  }

  function FilesHeaderAction(props: FilesActionProps) {
    const codeTotal = useActiveCodeTotal(props)
    const show = useSyncExternalStore(preferences.local.subscribe, preferences.local.getSnapshot)

    if (!show) return null
    const tooltip = codeTotal !== undefined
      ? t('filesAction.withCount', { count: codeTotal.toLocaleString() })
      : t('filesAction.label')

    return (
      <Tooltip label={tooltip} side="bottom" delayMs={400}>
        <button
          type="button"
          className="dsh-iceberg-files-btn"
          aria-label={tooltip}
          data-iceberg-files-action
          onClick={() => {
            sidebarRight.openTab(TAB_KIND, {
              params: { path: props.absolutePath },
            })
          }}
        >
          <IcebergIcon size={15} />
        </button>
      </Tooltip>
    )
  }

  function BundleConfigView(props: BundleConfigProps) {
    return (
      <IcebergDetailSettings
        view={props.view}
        preferences={preferences}
        t={t}
      />
    )
  }

  const definition: SidebarRightTabDefinition = {
    id: TAB_ID,
    kind: TAB_KIND,
    title: () => t('guide.title'),
    guide: [{
      id: GUIDE_ID,
      order: GUIDE_ORDER,
      title: () => t('guide.title'),
      description: () => t('guide.description'),
      icon: IcebergIcon,
    }],
  }

  ctx.effect(() => sidebarRightTabs.register(definition), 'dsh-iceberg: sidebar tab type')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab', () => slots.register({
    name: 'sidebar.right.pane.tab',
    key: TAB_ID,
    locale: NS,
  }, IcebergTabBody)), 'dsh-iceberg: sidebar tab body')
  ctx.effect(() => slots.inject('sidebar.right.pane.tab.title', () => slots.register({
    name: 'sidebar.right.pane.tab.title',
    key: TAB_ID,
    locale: NS,
  }, IcebergTabTitle)), 'dsh-iceberg: sidebar tab title')
  ctx.effect(() => slots.inject('sidebar.right.tab.files.actions', () => slots.register({
    name: 'sidebar.right.tab.files.actions',
    id: FILES_ACTION_ID,
    locale: NS,
  }, FilesHeaderAction)), 'dsh-iceberg: files header action')
  ctx.effect(() => slots.inject('plugins.bundle.config', () => slots.register({
    name: 'plugins.bundle.config',
    key: PACKAGE_NAME,
    locale: NS,
  }, BundleConfigView)), 'dsh-iceberg: bundle config')
}
