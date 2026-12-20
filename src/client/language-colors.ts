/** Harmonized muted language palette readable across DSH light and dark themes. */

const LANGUAGE_COLORS: Readonly<Record<string, string>> = {
  TypeScript: '#3178c6',
  TSX: '#5b9be6',
  JavaScript: '#d4a72c',
  JSX: '#e2b94b',
  CSS: '#8663d1',
  SCSS: '#c66ca0',
  HTML: '#d96b43',
  Rust: '#b76e4b',
  Python: '#4b9e6e',
  Go: '#3ea6b8',
  Java: '#c47b47',
  Kotlin: '#8f6bd8',
  Swift: '#df6b4a',
  C: '#6f7c91',
  'C++': '#5e76a6',
  'C#': '#7a68b8',
  Ruby: '#b94f5c',
  PHP: '#6d77b8',
  Shell: '#5b8f6a',
  Zsh: '#5b8f6a',
  Bash: '#5b8f6a',
  JSON: '#c58a1c',
  YAML: '#a8556f',
  TOML: '#7a828f',
  Markdown: '#64748b',
  'Plain Text': '#7c8594',
  SQL: '#4f86b8',
  Vue: '#47a37e',
  Svelte: '#d45f3e',
}

const FALLBACK_COLORS = ['#64748b', '#7b8794', '#5c7fa3', '#7f72a8', '#5e9682', '#9c835c'] as const

export function languageColor(language: string): string {
  const known = LANGUAGE_COLORS[language]
  if (known !== undefined) return known
  let hash = 0
  for (let i = 0; i < language.length; i += 1) {
    hash = ((hash << 5) - hash + language.charCodeAt(i)) | 0
  }
  return FALLBACK_COLORS[Math.abs(hash) % FALLBACK_COLORS.length]
}

const SHORT_NAMES: Readonly<Record<string, string>> = {
  TypeScript: 'TS',
  JavaScript: 'JS',
  Markdown: 'MD',
  'Plain Text': 'Text',
  Python: 'Py',
  Shell: 'Sh',
}

export function shortLanguageName(language: string): string {
  return SHORT_NAMES[language] ?? language
}
