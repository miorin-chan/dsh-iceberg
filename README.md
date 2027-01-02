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
- Set the default order and which files to include on the plugin detail page for all clients using the same DSH profile.
  Toolbar changes affect the current tab only.
  The Files button setting stays in this browser or desktop app.
- Instant path and filename filtering auto-expands matching branches and restores previous expansion on `Esc`.
- Shares `<workspace>/.kanon/repositories.json` and the **Manage Repositories** dialog
  with Repo Atelier (supporting both Git and Jujutsu): automatically scans nested repositories ignored
  by outer `.gitignore` at recursive depth 1 plus configured rules (each respecting its own `.gitignore`,
  skipping linked worktrees), with a quiet dismissible hint when unlisted depth-2 repositories are detected.
- Built-in cancellable Rust `tokei` binding (`@miorin/tokei-napi`) with incremental updates after agent file edits.
- If a manual refresh fails, you can still browse the last successful scan for this workspace, see when it ran,
  and select **Retry** to scan again.

## Install and Check

Install `@miorin/dsh-iceberg` to use the plugin.
Build the linked [preferences package](../../packages/dsh-client-preferences/README.md) in a fresh source checkout
before running the plugin checks.

```sh
pnpm --dir ../../packages/dsh-client-preferences install --frozen-lockfile
pnpm install --offline --ignore-scripts
pnpm test
pnpm run check
```

See [DESIGN.md](DESIGN.md) and [docs/README.md](docs/README.md) for details.
