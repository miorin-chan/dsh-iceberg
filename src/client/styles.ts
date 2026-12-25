/** Token-only styles mirroring `@deepseek-ai/dsh-client-ui-sidebar-files` geometry. */

export const icebergCss = `
.dsh-iceberg-tab-title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  max-width: 100%;
  padding-right: 18px;
}
.dsh-iceberg-tab-title[data-has-count='true'] {
  padding-right: 28px;
}
.dsh-iceberg-tab-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: currentColor;
}
.dsh-iceberg-tab-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-iceberg-tab-count {
  flex: none;
  font-size: 11px;
  font-weight: 400;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}

.dsh-iceberg-files-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  cursor: pointer;
}
@media (hover: hover) {
  .dsh-iceberg-files-btn:hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-iceberg-files-btn:active {
  background: var(--dsw-alias-interactive-bg-active);
}
.dsh-iceberg-files-btn:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}

.dsh-iceberg-page {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  height: 100%;
  min-height: 0;
  color: var(--dsw-alias-label-primary);
  font-size: var(--dsh-content-font-size-secondary, 13px);
  line-height: 1.5;
  container-type: inline-size;
}

.dsh-iceberg-header {
  display: flex;
  flex: none;
  align-items: center;
  gap: 2px;
  height: 38px;
  padding: 0 8px 0 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
/* The header in the selector outranks the host path label's own font size. */
.dsh-iceberg-header .dsh-iceberg-path {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 12.5px;
}
.dsh-iceberg-tool {
  position: relative;
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  padding: 0;
  color: var(--dsw-alias-label-secondary);
  background: transparent;
  border: 0;
  border-radius: var(--dsw-radius-sm, 8px);
  cursor: pointer;
}
.dsh-iceberg-tool[aria-pressed='true'],
.dsh-iceberg-tool[data-active='true'] {
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
}
.dsh-iceberg-tool:disabled {
  opacity: 0.5;
  cursor: default;
}
@media (hover: hover) {
  .dsh-iceberg-tool:not(:disabled):hover {
    color: var(--dsw-alias-label-primary);
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dsh-iceberg-tool[aria-pressed='true']:not(:disabled):hover,
  .dsh-iceberg-tool[data-active='true']:not(:disabled):hover {
    color: var(--dsw-alias-state-business-primary);
    background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 18%, transparent);
  }
}
.dsh-iceberg-tool:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dsh-iceberg-tool-dot {
  position: absolute;
  top: 5px;
  right: 5px;
  width: 6px;
  height: 6px;
  border-radius: 50%;
  corner-shape: round;
  background: var(--dsw-alias-state-business-primary);
  pointer-events: none;
}

.dsh-iceberg-hint-bar {
  display: flex;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 6px 10px 6px 12px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 7%, transparent);
  color: var(--dsw-alias-label-secondary);
  font-size: 11.5px;
  line-height: 1.35;
}
.dsh-iceberg-hint-text {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.dsh-iceberg-hint-action {
  flex: none;
  padding: 2px 7px;
  border: 0.5px solid color-mix(in srgb, var(--dsw-alias-state-business-primary) 35%, transparent);
  border-radius: 6px;
  background: transparent;
  color: var(--dsw-alias-state-business-primary);
  font: inherit;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
}
@media (hover: hover) {
  .dsh-iceberg-hint-action:hover {
    background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
  }
}
.dsh-iceberg-hint-action:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}

.dsh-iceberg-summary {
  display: flex;
  flex: none;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px 9px;
  border-bottom: 0.5px solid var(--dsw-alias-border-l1);
}
.dsh-iceberg-summary-top {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 6px 8px;
}
.dsh-iceberg-metric {
  display: inline-flex;
  align-items: baseline;
  gap: 5px;
  font-variant-numeric: tabular-nums;
}
.dsh-iceberg-metric-num {
  font-size: 18px;
  font-weight: 600;
  line-height: 1.1;
  letter-spacing: -0.02em;
  color: var(--dsw-alias-label-primary);
}
.dsh-iceberg-metric-unit {
  font-size: 11.5px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-iceberg-metric-files {
  margin-left: 2px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
}

.dsh-iceberg-facets {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
}
.dsh-iceberg-pill {
  display: inline-flex;
  align-items: center;
  height: 21px;
  padding: 0 7px;
  font-size: 11px;
  line-height: 1;
  color: var(--dsw-alias-label-tertiary);
  background: transparent;
  border: 0.5px solid var(--dsw-alias-border-l2);
  border-radius: 999px;
  corner-shape: round;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-iceberg-pill[aria-pressed='true'],
.dsh-iceberg-pill[data-locked='true'] {
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 11%, transparent);
  border-color: color-mix(in srgb, var(--dsw-alias-state-business-primary) 30%, transparent);
  font-weight: 500;
}
.dsh-iceberg-pill[data-locked='true'] {
  cursor: default;
}
@media (hover: hover) {
  .dsh-iceberg-pill:not([data-locked='true']):hover {
    background: var(--dsw-alias-interactive-bg-hover);
    color: var(--dsw-alias-label-primary);
  }
  .dsh-iceberg-pill[aria-pressed='true']:not([data-locked='true']):hover {
    background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 17%, transparent);
    color: var(--dsw-alias-state-business-primary);
  }
}
.dsh-iceberg-pill:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}

.dsh-iceberg-bar {
  display: flex;
  gap: 1.5px;
  width: 100%;
  height: 6px;
  overflow: hidden;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l1);
}
.dsh-iceberg-bar-seg {
  height: 100%;
  min-width: 2px;
  padding: 0;
  border: 0;
  border-radius: 2px;
  cursor: pointer;
  transition: opacity 120ms ease;
}
.dsh-iceberg-bar-seg[data-dimmed='true'] {
  opacity: 0.25;
}

.dsh-iceberg-legend {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  font-size: 11px;
  color: var(--dsw-alias-label-secondary);
  font-variant-numeric: tabular-nums;
}
.dsh-iceberg-lang-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 1px 4px;
  margin: 0 -4px;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 0;
  border-radius: 6px;
  cursor: pointer;
  white-space: nowrap;
}
.dsh-iceberg-lang-chip[aria-pressed='true'] {
  color: var(--dsw-alias-state-business-primary);
  background: color-mix(in srgb, var(--dsw-alias-state-business-primary) 12%, transparent);
  font-weight: 500;
}
.dsh-iceberg-lang-chip[data-dimmed='true'] {
  opacity: 0.45;
}
@media (hover: hover) {
  .dsh-iceberg-lang-chip:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
}
.dsh-iceberg-lang-chip:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: 1px;
}
.dsh-iceberg-lang-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  corner-shape: round;
  flex: none;
}
.dsh-iceberg-lang-pct {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-iceberg-lang-hint {
  margin-left: auto;
  color: var(--dsw-alias-label-tertiary);
  font-size: 11px;
}

.dsh-iceberg-search-wrap {
  flex: none;
  padding: 8px 10px 4px;
}
.dsh-iceberg-search-field {
  display: flex;
  align-items: center;
  gap: 4px;
  height: 30px;
  padding: 0 4px 0 8px;
  border: 1px solid var(--dsw-alias-border-l4);
  border-radius: var(--dsw-radius-md, 10px);
  background: var(--dsw-alias-bg-base);
}
.dsh-iceberg-search-field:focus-within {
  border-color: var(--dsw-alias-state-business-primary);
}
.dsh-iceberg-search-icon {
  flex: none;
  color: var(--dsw-alias-label-tertiary);
  display: inline-flex;
  align-items: center;
}
.dsh-iceberg-search-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 0 4px;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 12.5px;
  background: transparent;
  border: 0;
  outline: none;
}
.dsh-iceberg-search-input::placeholder {
  color: var(--dsw-alias-label-dimmed);
}
.dsh-iceberg-search-input::-webkit-search-cancel-button {
  display: none;
}
.dsh-iceberg-search-status {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  padding: 3px 14px 4px;
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}

.dsh-iceberg-body {
  flex: 1 1 auto;
  min-height: 0;
  padding: 4px 6px 8px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.dsh-iceberg-tree {
  margin: 0;
  padding: 0;
  list-style: none;
}
.dsh-iceberg-row {
  display: flex;
  align-items: center;
  width: 100%;
  min-width: 0;
  gap: 6px;
  padding: 5px 10px;
  color: var(--dsw-alias-label-primary);
  font: inherit;
  font-size: 13px;
  line-height: 1.45;
  text-align: left;
  background: transparent;
  border: 0;
  border-radius: var(--dsw-radius-md, 9px);
  cursor: pointer;
}
.dsh-iceberg-row[data-zero='true'] {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-iceberg-row[aria-current='true'] {
  background: var(--dsw-alias-interactive-bg-active);
}
@media (hover: hover) {
  .dsh-iceberg-row:hover {
    background: var(--dsw-alias-interactive-bg-hover);
  }
  .dsh-iceberg-row[aria-current='true']:hover {
    background: var(--dsw-alias-interactive-bg-active);
  }
}
.dsh-iceberg-row:focus-visible {
  outline: var(--dsw-focus-ring-width, 2px) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));
  outline-offset: -2px;
}
.dsh-iceberg-row-icon {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  color: var(--dsw-alias-label-tertiary);
}
.dsh-iceberg-row-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.dsh-iceberg-row-name[data-kind='directory'] {
  font-weight: 500;
}
.dsh-iceberg-match {
  color: var(--dsw-alias-state-business-primary);
  background: transparent;
  font-weight: 600;
}
.dsh-iceberg-row-stat {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--dsw-alias-label-secondary);
}
.dsh-iceberg-row-stat[data-kind='directory'] {
  color: var(--dsw-alias-label-tertiary);
}
.dsh-iceberg-row-bar {
  width: 36px;
  height: 4px;
  border-radius: 999px;
  corner-shape: round;
  background: var(--dsw-alias-border-l1);
  overflow: hidden;
  flex: none;
}
.dsh-iceberg-row-bar > i {
  display: block;
  height: 100%;
  border-radius: 999px;
  corner-shape: round;
}

.dsh-iceberg-note {
  margin: 0;
  padding: 16px 14px;
  color: var(--dsw-alias-label-tertiary);
  font-size: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
.dsh-iceberg-loading-row {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}
.dsh-iceberg-error {
  color: var(--dsw-alias-state-error-primary, #d93025);
  overflow-wrap: anywhere;
}

.dsh-iceberg-foot {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  height: 28px;
  padding: 0 12px;
  border-top: 0.5px solid var(--dsw-alias-border-l1);
  font-size: 11px;
  color: var(--dsw-alias-label-tertiary);
  font-variant-numeric: tabular-nums;
}

@container (max-width: 300px) {
  .dsh-iceberg-lang-hint {
    display: none;
  }
  .dsh-iceberg-row-bar {
    width: 24px;
  }
}

@media (pointer: coarse) {
  .dsh-iceberg-search-input {
    font-size: 16px;
  }
  .dsh-iceberg-tool,
  .dsh-iceberg-files-btn {
    width: 32px;
    height: 32px;
  }
}

@media (prefers-reduced-motion: reduce) {
  .dsh-iceberg-bar-seg {
    transition: none;
  }
}
`
