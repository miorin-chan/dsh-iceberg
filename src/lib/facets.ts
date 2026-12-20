/** Semantic facet classifier separating source, tests, config, documentation, and lockfiles. */
import type { FacetId, FileCodeStat, IcebergPreferences } from './types.js'

const LOCK_FILENAMES = new Set([
  'pnpm-lock.yaml',
  'package-lock.json',
  'npm-shrinkwrap.json',
  'yarn.lock',
  'cargo.lock',
  'poetry.lock',
  'uv.lock',
  'pipfile.lock',
  'composer.lock',
  'gemfile.lock',
  'go.sum',
  'flake.lock',
  'bun.lock',
  'bun.lockb',
  'deno.lock',
  'gradle.lockfile',
])

const DOC_LANGUAGES = new Set([
  'Markdown',
  'Plain Text',
  'reStructuredText',
  'AsciiDoc',
  'Org',
  'TeX',
  'LaTeX',
  'Djot',
  'Typst',
])

const CONFIG_LANGUAGES = new Set([
  'JSON',
  'JSON5',
  'JSONC',
  'YAML',
  'TOML',
  'INI',
  'Properties',
  'XML',
  'HCL',
  'Terraform',
  'Nix',
  'Dockerfile',
  'Ignore',
])

const TEST_DIR_SEGMENTS = new Set([
  'test',
  'tests',
  '__tests__',
  '__mocks__',
  '__fixtures__',
  'spec',
  'specs',
  'e2e',
  'fixtures',
])

const TEST_FILE_PATTERN = /(?:\.(?:test|spec)\.[a-z0-9]+|_test\.(?:go|rs|py|rb|exs?)|^test_[^/]+\.py)$/iu
const CONFIG_FILE_PATTERN = /(?:^(?:package|tsconfig(?:\.[^/]+)?|jsconfig|biome|deno|turbo|vercel|netlify)\.json$|\.config\.[cm]?[jt]s$|^prek\.toml$|^cargo\.toml$|^pnpm-workspace\.yaml$|^\.editorconfig$|^\.gitignore$|^\.gitattributes$|^\.npmrc$|^dockerfile)/iu
const DOC_FILE_PATTERN = /^(?:license|notice|copying|changelog|readme|agents(?:\.local)?|design|implementation|contributing|code_of_conduct)(?:\.[^/]+)?$/iu

/** Classify one workspace-relative file path and tokei language into a semantic facet. */
export function classifyFacet(relativePath: string, language: string): FacetId {
  const normalized = relativePath.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
  const segments = normalized.toLowerCase().split('/')
  const name = segments.at(-1) ?? ''

  if (LOCK_FILENAMES.has(name) || name.endsWith('.lock') || name.endsWith('-lock.yaml') || name.endsWith('-lock.json')) {
    return 'lock'
  }
  if (DOC_LANGUAGES.has(language) || DOC_FILE_PATTERN.test(name) || name.endsWith('.md') || name.endsWith('.txt')) {
    return 'doc'
  }
  if (segments.slice(0, -1).some(seg => TEST_DIR_SEGMENTS.has(seg)) || TEST_FILE_PATTERN.test(name)) {
    return 'test'
  }
  if (CONFIG_LANGUAGES.has(language) || CONFIG_FILE_PATTERN.test(name)) {
    return 'config'
  }
  return 'source'
}

/** Build the active facet set from user preferences (`source` and `config` stay included by default). */
export function activeFacetsFromPreferences(prefs: Pick<IcebergPreferences, 'includeTests' | 'includeDocs' | 'includeLocks'>): ReadonlySet<FacetId> {
  const set = new Set<FacetId>(['source', 'config'])
  if (prefs.includeTests) set.add('test')
  if (prefs.includeDocs) set.add('doc')
  if (prefs.includeLocks) set.add('lock')
  return set
}

/** Sum `file.code` across files matching active facets without building a directory trie. */
export function sumActiveCode(
  files: readonly FileCodeStat[],
  prefs: Pick<IcebergPreferences, 'includeTests' | 'includeDocs' | 'includeLocks'>,
): number {
  const facets = activeFacetsFromPreferences(prefs)
  let total = 0
  for (const file of files) {
    if (facets.has(classifyFacet(file.path, file.language))) total += file.code
  }
  return total
}
