# Changelog

## Unreleased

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
