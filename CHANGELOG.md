# Changelog

## 0.1.6 — 2027-01-02

- Upgrade `@miorin/workspace-repositories` to `0.1.3` with context-provided primitives, per-locale subpaths,
  `@miorin/workbench-ui` modal dialog handling, and `.kanon/repositories.json` shared configuration.

## 0.1.4 — 2026-12-30

- Refresh file counts after successful native and PTC writes, including new files and changes missing
  from the turn summary.
- Preserve creation permissions and check file versions when writing repository settings.

## 0.1.3 — 2026-12-29

- Expose switch control in atlas settings.
- Mount styles via shared mountPluginStyle with data-plugin attribution.
- Adopt declarative plugin build template.
- Drop per-repo corner-shape test covered by check-client.
- Upgrade `@miorin/tokei-napi` dependency to `^0.1.1`.

## 0.1.2 — 2026-12-28

- Use the shared libraries for local display preferences and repository requests.
- Minify the client bundle to reduce the amount of code each page parses.

## 0.1.1

- Support the DSH 0.4.0 release line; DSH 0.3.0 stays on 0.1.0.
- Remove needless scrollbars from the repository dialog, collapse its discovered-repository list
  when the header is closed, and restore its button layout.
- Apply the intended 12.5px font size to the path in the panel header, which the host label style used to override.

## 0.1.0

- Initial release of Tip of the iceberg (`@miorin/dsh-iceberg`), backed by cross-platform `@miorin/tokei-napi` (macOS,
  Windows, and Linux).
- Added right-sidebar code-volume file tree with `code-mixed`, `code-dirs-first`, and `name` sort view options.
- Added semantic facet toggles (`source`, `test`, `doc`, `lock`), clickable language bar,
  instant path filtering, and native Files header action.
- Added nested Git and Jujutsu repository discovery and `.dsh/repositories.json` configuration
  via `@miorin/workspace-repositories`.
- Localized the panel and detail settings into 8 languages (`en`, `zh`, `ja`, `de`, `es`,
  `fr`, `pt`, `ru`), noting on the detail page that settings are saved only in the current browser or desktop app.
