/** Original geometric iceberg and sort icons for `@miorin/dsh-iceberg`. */
import type { SVGProps } from 'react'

/** 16×16 geometric iceberg icon: crisp tip above the waterline, stratified bars below. */
export function IcebergIcon({ size = 16, ...rest }: SVGProps<SVGSVGElement> & { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...rest}>
      <path d="M5.2 6.8L8.2 2.4L10.6 5.5L11.5 4.6L13 6.8H5.2Z" fill="currentColor" opacity="0.92" />
      <line x1="2" y1="8.1" x2="14" y2="8.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" opacity="0.55" />
      <rect x="2.6" y="9.8" width="10.8" height="1.7" rx="0.85" fill="currentColor" opacity="0.72" />
      <rect x="4.1" y="12.6" width="7.8" height="1.7" rx="0.85" fill="currentColor" opacity="0.42" />
    </svg>
  )
}

/** 16×16 descending bars icon for the sort view-option button. */
export function SortBarsIcon({ size = 15, ...rest }: SVGProps<SVGSVGElement> & { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...rest}>
      <path
        d="M2.5 4h8.5M2.5 8h6M2.5 12h3.5M12.5 4v8m0 0-2-2m2 2 2-2"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** 16×16 gear icon matching VCS Panel's Manage Repositories toolbar entry. */
export function ManageReposIcon({ size = 15, ...rest }: SVGProps<SVGSVGElement> & { readonly size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" {...rest}>
      <circle cx="8" cy="8" r="2.25" stroke="currentColor" strokeWidth="1.3" />
      <path
        d="M8 2.1v1.4M8 12.5v1.4M2.1 8h1.4M12.5 8h1.4M3.83 3.83l.99.99M11.18 11.18l.99.99M12.17 3.83l-.99.99M4.82 11.18l-.99.99"
        stroke="currentColor"
        strokeWidth="1.3"
        strokeLinecap="round"
      />
    </svg>
  )
}
