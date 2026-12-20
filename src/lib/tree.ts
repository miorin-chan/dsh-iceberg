/** Pure directory-trie aggregation, facet/language/path filtering, and view sorting. */
import { classifyFacet } from './facets.js'
import type { FacetId, FileCodeStat, SortMode } from './types.js'

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

/** Aggregated counts for one file or directory subtree. */
export interface LineTotals {
  readonly code: number
  readonly comments: number
  readonly blanks: number
  readonly fileCount: number
}

/** One language bucket in the overview bar and filter chips. */
export interface LanguageBreakdown {
  readonly language: string
  readonly code: number
  readonly comments: number
  readonly blanks: number
  readonly fileCount: number
  readonly share: number
}

/** One node in the aggregated directory trie. */
export interface TreeNode {
  readonly path: string
  readonly name: string
  readonly kind: 'directory' | 'file'
  readonly language?: string
  readonly facet?: FacetId
  readonly blobsCount?: number
  readonly blobsCode?: number
  readonly totals: LineTotals
  readonly children: readonly TreeNode[]
  /** Maximum `totals.code` among siblings under the same parent (for micro-bar scaling). */
  readonly siblingMaxCode: number
  /** Parent directory `totals.code` (for hover percentage share). */
  readonly parentCode: number
}

/** One flattened visible row produced when rendering the expanded tree. */
export interface VisibleTreeRow {
  readonly node: TreeNode
  readonly depth: number
  readonly expanded: boolean
}

/** Input options controlling which files enter the view and how siblings are ordered. */
export interface BuildViewOptions {
  readonly facets: ReadonlySet<FacetId>
  readonly languageFilter?: string | null
  readonly query?: string
  readonly sortMode: SortMode
}

/** Complete computed view snapshot for rendering the panel with zero recomputation lag. */
export interface IcebergView {
  readonly rootTotals: LineTotals
  readonly languages: readonly LanguageBreakdown[]
  readonly rootChildren: readonly TreeNode[]
  readonly matchedFiles: number
  readonly matchedDirs: ReadonlySet<string>
  readonly isFiltering: boolean
  readonly facetTotals: Readonly<Record<FacetId, LineTotals>>
}

interface MutableTotals {
  code: number
  comments: number
  blanks: number
  fileCount: number
}

interface MutableNode {
  readonly path: string
  readonly name: string
  readonly kind: 'directory' | 'file'
  language?: string
  facet?: FacetId
  blobsCount?: number
  blobsCode?: number
  readonly totals: MutableTotals
  readonly childMap: Map<string, MutableNode>
}

function emptyTotals(): MutableTotals {
  return { code: 0, comments: 0, blanks: 0, fileCount: 0 }
}

function addTotals(target: MutableTotals, file: FileCodeStat): void {
  target.code += file.code
  target.comments += file.comments
  target.blanks += file.blanks
  target.fileCount += 1
}

function fileMatchesQuery(path: string, normalizedQuery: string): boolean {
  if (normalizedQuery === '') return true
  const lowerPath = path.toLowerCase()
  if (normalizedQuery.includes('/')) return lowerPath.includes(normalizedQuery)
  const slash = lowerPath.lastIndexOf('/')
  const name = slash < 0 ? lowerPath : lowerPath.slice(slash + 1)
  return name.includes(normalizedQuery)
}

/** Compare two sibling nodes under the chosen {@link SortMode}. */
export function compareTreeNodes(left: TreeNode, right: TreeNode, sortMode: SortMode): number {
  if (sortMode === 'name') {
    const dirOrder = Number(right.kind === 'directory') - Number(left.kind === 'directory')
    return dirOrder !== 0 ? dirOrder : byName.compare(left.name, right.name)
  }
  if (sortMode === 'code-dirs-first') {
    const dirOrder = Number(right.kind === 'directory') - Number(left.kind === 'directory')
    if (dirOrder !== 0) return dirOrder
    const codeOrder = right.totals.code - left.totals.code
    return codeOrder !== 0 ? codeOrder : byName.compare(left.name, right.name)
  }
  // 'code-mixed': directories and files compete together strictly by code lines descending.
  const codeOrder = right.totals.code - left.totals.code
  if (codeOrder !== 0) return codeOrder
  const dirOrder = Number(right.kind === 'directory') - Number(left.kind === 'directory')
  return dirOrder !== 0 ? dirOrder : byName.compare(left.name, right.name)
}

function finalizeNode(node: MutableNode, parentCode: number, siblingMaxCode: number, sortMode: SortMode): TreeNode {
  const rawChildren = [...node.childMap.values()]
  const maxChildCode = rawChildren.reduce((max, child) => Math.max(max, child.totals.code), 0)
  const finalizedChildren = rawChildren
    .map(child => finalizeNode(child, node.totals.code, maxChildCode, sortMode))
    .sort((a, b) => compareTreeNodes(a, b, sortMode))

  return {
    path: node.path,
    name: node.name,
    kind: node.kind,
    ...(node.language !== undefined ? { language: node.language } : {}),
    ...(node.facet !== undefined ? { facet: node.facet } : {}),
    ...(node.blobsCount !== undefined ? { blobsCount: node.blobsCount } : {}),
    ...(node.blobsCode !== undefined ? { blobsCode: node.blobsCode } : {}),
    totals: {
      code: node.totals.code,
      comments: node.totals.comments,
      blanks: node.totals.blanks,
      fileCount: node.totals.fileCount,
    },
    children: finalizedChildren,
    siblingMaxCode,
    parentCode,
  }
}

/**
 * Aggregate flat file stats into a filtered, sorted directory trie.
 *
 * Host `file.code` is used uniformly for files, directories, languages, and totals so
 * every parent strictly equals the sum of its visible children (embedded `blobs` are
 * preserved as tooltip metadata rather than double-counted into mismatched totals).
 */
export function buildIcebergView(files: readonly FileCodeStat[], options: BuildViewOptions): IcebergView {
  const normalizedQuery = (options.query ?? '').trim().toLowerCase()
  const languageFilter = options.languageFilter ?? null
  const isFiltering = normalizedQuery !== '' || (languageFilter !== null && languageFilter !== '')

  const facetTotals: Record<FacetId, MutableTotals> = {
    source: emptyTotals(),
    test: emptyTotals(),
    config: emptyTotals(),
    doc: emptyTotals(),
    lock: emptyTotals(),
  }

  const languageBuckets = new Map<string, MutableTotals>()
  const root: MutableNode = {
    path: '',
    name: '',
    kind: 'directory',
    totals: emptyTotals(),
    childMap: new Map(),
  }
  const matchedDirs = new Set<string>()
  let totalForLangBar = 0

  for (const file of files) {
    const facet = classifyFacet(file.path, file.language)
    addTotals(facetTotals[facet], file)

    if (!options.facets.has(facet)) continue
    if (!fileMatchesQuery(file.path, normalizedQuery)) continue

    let bucket = languageBuckets.get(file.language)
    if (bucket === undefined) {
      bucket = emptyTotals()
      languageBuckets.set(file.language, bucket)
    }
    addTotals(bucket, file)
    totalForLangBar += file.code

    if (languageFilter !== null && languageFilter !== '' && file.language !== languageFilter) {
      continue
    }

    addTotals(root.totals, file)
    const segments = file.path.replace(/\\/g, '/').split('/').filter(Boolean)
    if (segments.length === 0) continue

    let current = root
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]
      const isLast = i === segments.length - 1
      const path = current.path === '' ? seg : `${current.path}/${seg}`
      let next = current.childMap.get(seg)
      if (next === undefined) {
        next = {
          path,
          name: seg,
          kind: isLast ? 'file' : 'directory',
          totals: emptyTotals(),
          childMap: new Map(),
        }
        current.childMap.set(seg, next)
      }
      addTotals(next.totals, file)
      if (!isLast) {
        matchedDirs.add(path)
      } else {
        next.language = file.language
        next.facet = facet
        if (file.blobs.length > 0) {
          next.blobsCount = file.blobs.length
          next.blobsCode = file.blobs.reduce((sum, b) => sum + b.code, 0)
        }
      }
      current = next
    }
  }

  const languages: LanguageBreakdown[] = [...languageBuckets.entries()]
    .map(([language, totals]) => ({
      language,
      code: totals.code,
      comments: totals.comments,
      blanks: totals.blanks,
      fileCount: totals.fileCount,
      share: totalForLangBar > 0 ? totals.code / totalForLangBar : 0,
    }))
    .sort((a, b) => (b.code - a.code) || (b.fileCount - a.fileCount) || byName.compare(a.language, b.language))

  const rootFinal = finalizeNode(root, root.totals.code, root.totals.code, options.sortMode)

  return {
    rootTotals: rootFinal.totals,
    languages,
    rootChildren: rootFinal.children,
    matchedFiles: rootFinal.totals.fileCount,
    matchedDirs,
    isFiltering,
    facetTotals,
  }
}

/** Flatten expanded directory nodes into render order. */
export function flattenVisibleRows(
  children: readonly TreeNode[],
  expanded: ReadonlySet<string>,
  autoExpandAll: boolean,
): readonly VisibleTreeRow[] {
  const rows: VisibleTreeRow[] = []
  function visit(nodes: readonly TreeNode[], depth: number): void {
    for (const node of nodes) {
      const isDir = node.kind === 'directory'
      const isExpanded = isDir && (autoExpandAll || expanded.has(node.path))
      rows.push({ node, depth, expanded: isExpanded })
      if (isExpanded && node.children.length > 0) {
        visit(node.children, depth + 1)
      }
    }
  }
  visit(children, 0)
  return rows
}

/** Compute case-insensitive highlight `[start, end)` ranges for `query` inside `text`. */
export function highlightRanges(text: string, query: string): readonly (readonly [number, number])[] {
  const trimmed = query.trim()
  if (trimmed === '') return []
  const needle = trimmed.includes('/') ? trimmed.slice(trimmed.lastIndexOf('/') + 1) : trimmed
  if (needle === '') return []
  const lowerText = text.toLowerCase()
  const lowerNeedle = needle.toLowerCase()
  const ranges: [number, number][] = []
  let from = 0
  while (from <= lowerText.length - lowerNeedle.length) {
    const idx = lowerText.indexOf(lowerNeedle, from)
    if (idx === -1) break
    ranges.push([idx, idx + lowerNeedle.length])
    from = idx + lowerNeedle.length
  }
  return ranges
}

/** Format a line count compactly for tab chips (`43628` -> `43.6k`). */
export function formatCompactCount(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`
  return String(value)
}

/** Return ancestor directory relative paths for expanding down to `targetPath`. */
export function ancestorPathsOf(relativePath: string): readonly string[] {
  const segments = relativePath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').split('/').filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < segments.length; i += 1) {
    out.push(segments.slice(0, i + 1).join('/'))
  }
  return out
}
