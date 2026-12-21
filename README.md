# @miorin/dsh-iceberg

English | [中文](README.zh.md)

**Tip of the iceberg** adds a native-style right-sidebar code-volume file tree to DeepSeek Harness,
powered by [`@miorin/tokei-napi`](../../packages/tokei-napi/README.md).

## Features

- Opens from the right-sidebar guide (next to native Files) or from the quick-action button in the native Files header.
- Three switchable view sort options: **By code lines (mixed)** (default), **Directories first, by code**,
  and **By name (A–Z)**.
- Interactive language bar and facet toggles (`Source`, `+Tests`, `+Docs`,
  `+Locks`) recalculate directory totals in memory.
- Instant path and filename filtering auto-expands matching branches and restores previous expansion on `Esc`.
- Built-in cancellable Rust `tokei` binding (`@miorin/tokei-napi`) with incremental updates after agent file edits.

## Install and Check

Install `@miorin/dsh-iceberg` on its own or enable it on demand
from **Atlas Modular Improvement Plan** (`@miorin/dsh-atlas-atlas`).
Standalone development:

```sh
pnpm install --offline --ignore-scripts
npm test
npm run check
```

See [DESIGN.md](DESIGN.md) and [docs/README.md](docs/README.md) for details.
