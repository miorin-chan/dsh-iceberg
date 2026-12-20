import assert from 'node:assert/strict'
import { test } from 'node:test'
import { activeFacetsFromPreferences, classifyFacet } from '../lib/facets.js'
import {
  ancestorPathsOf,
  buildIcebergView,
  flattenVisibleRows,
  formatCompactCount,
  highlightRanges,
} from '../lib/tree.js'
import type { FileCodeStat } from '../lib/types.js'

const SAMPLE_FILES: readonly FileCodeStat[] = [
  { path: 'src/big.css', language: 'CSS', code: 300, comments: 10, blanks: 20, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'src/sub/a.ts', language: 'TypeScript', code: 120, comments: 5, blanks: 10, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'src/sub/b.tsx', language: 'TSX', code: 80, comments: 2, blanks: 4, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'src/tiny/index.ts', language: 'TypeScript', code: 20, comments: 0, blanks: 2, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'package.json', language: 'JSON', code: 30, comments: 0, blanks: 0, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'test/app.test.ts', language: 'TypeScript', code: 400, comments: 0, blanks: 10, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  { path: 'pnpm-lock.yaml', language: 'YAML', code: 500, comments: 0, blanks: 5, blobs: [], mtimeMs: 1, sizeBytes: 1 },
  {
    path: 'README.md',
    language: 'Markdown',
    code: 0,
    comments: 50,
    blanks: 10,
    blobs: [{ language: 'JSON', code: 8, comments: 0, blanks: 0 }],
    mtimeMs: 1,
    sizeBytes: 1,
  },
]

test('classifyFacet separates source, config, test, doc, and lockfiles', () => {
  assert.equal(classifyFacet('src/index.ts', 'TypeScript'), 'source')
  assert.equal(classifyFacet('package.json', 'JSON'), 'config')
  assert.equal(classifyFacet('Cargo.toml', 'TOML'), 'config')
  assert.equal(classifyFacet('test/app.test.ts', 'TypeScript'), 'test')
  assert.equal(classifyFacet('src/__tests__/foo.tsx', 'TSX'), 'test')
  assert.equal(classifyFacet('src/foo.spec.js', 'JavaScript'), 'test')
  assert.equal(classifyFacet('README.md', 'Markdown'), 'doc')
  assert.equal(classifyFacet('LICENSE', 'Plain Text'), 'doc')
  assert.equal(classifyFacet('pnpm-lock.yaml', 'YAML'), 'lock')
  assert.equal(classifyFacet('Cargo.lock', 'TOML'), 'lock')
})

test('buildIcebergView enforces exact total/children consistency and respects all three SortModes', () => {
  const defaultFacets = activeFacetsFromPreferences({ includeTests: false, includeDocs: false, includeLocks: false })

  const mixed = buildIcebergView(SAMPLE_FILES, { facets: defaultFacets, sortMode: 'code-mixed' })
  // 300 + 120 + 80 + 20 + 30 = 550 (excludes test 400, lock 500, doc 0 / embedded blob 8)
  assert.equal(mixed.rootTotals.code, 550)
  assert.equal(mixed.rootTotals.fileCount, 5)
  assert.equal(mixed.languages.reduce((s, l) => s + l.code, 0), 550)
  assert.equal(mixed.rootChildren.reduce((s, c) => s + c.totals.code, 0), 550)

  const srcMixed = mixed.rootChildren.find(c => c.path === 'src')!
  assert.deepEqual(srcMixed.children.map(c => c.name), ['big.css', 'sub', 'tiny'])

  const dirsFirst = buildIcebergView(SAMPLE_FILES, { facets: defaultFacets, sortMode: 'code-dirs-first' })
  const srcDirs = dirsFirst.rootChildren.find(c => c.path === 'src')!
  assert.deepEqual(srcDirs.children.map(c => c.name), ['sub', 'tiny', 'big.css'])

  const byName = buildIcebergView(SAMPLE_FILES, { facets: defaultFacets, sortMode: 'name' })
  const srcName = byName.rootChildren.find(c => c.path === 'src')!
  assert.deepEqual(srcName.children.map(c => c.name), ['sub', 'tiny', 'big.css'])
  assert.deepEqual(byName.rootChildren.map(c => c.name), ['src', 'package.json'])
})

test('buildIcebergView keeps embedded blobs as metadata without inflating totals', () => {
  const withDocs = activeFacetsFromPreferences({ includeTests: false, includeDocs: true, includeLocks: false })
  const view = buildIcebergView(SAMPLE_FILES, { facets: withDocs, sortMode: 'code-mixed' })
  assert.equal(view.rootTotals.code, 550)
  const readme = view.rootChildren.find(c => c.path === 'README.md')!
  assert.equal(readme.blobsCount, 1)
  assert.equal(readme.blobsCode, 8)
})

test('buildIcebergView filters by language and query and auto-expands matched branches', () => {
  const defaultFacets = activeFacetsFromPreferences({ includeTests: false, includeDocs: false, includeLocks: false })
  const langFiltered = buildIcebergView(SAMPLE_FILES, {
    facets: defaultFacets,
    languageFilter: 'TypeScript',
    sortMode: 'code-mixed',
  })
  assert.equal(langFiltered.rootTotals.code, 140)
  assert.equal(langFiltered.matchedFiles, 2)
  assert.equal(langFiltered.isFiltering, true)
  // Language legend still lists CSS/TSX so users can switch languages directly.
  assert.ok(langFiltered.languages.some(l => l.language === 'CSS'))

  const queryFiltered = buildIcebergView(SAMPLE_FILES, {
    facets: defaultFacets,
    query: 'sub/b',
    sortMode: 'code-mixed',
  })
  assert.equal(queryFiltered.rootTotals.code, 80)
  assert.equal(queryFiltered.matchedFiles, 1)
  const rows = flattenVisibleRows(queryFiltered.rootChildren, new Set(), queryFiltered.isFiltering)
  assert.deepEqual(rows.map(r => r.node.path), ['src', 'src/sub', 'src/sub/b.tsx'])
})

test('highlightRanges, formatCompactCount, and ancestorPathsOf behave predictably', () => {
  assert.deepEqual(highlightRanges('FileDiff.ts', 'diff'), [[4, 8]])
  assert.deepEqual(highlightRanges('FileDiff.ts', 'src/diff'), [[4, 8]])
  assert.deepEqual(highlightRanges('alpha.ts', 'zzz'), [])
  assert.equal(formatCompactCount(42), '42')
  assert.equal(formatCompactCount(43628), '43.6k')
  assert.equal(formatCompactCount(1_250_000), '1.3M')
  assert.deepEqual(ancestorPathsOf('src/react/diff'), ['src', 'src/react', 'src/react/diff'])
})
