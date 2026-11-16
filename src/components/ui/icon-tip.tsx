import type { ReactNode } from 'react'

/**
 * A visible label for an icon-only button, shown on hover and on keyboard focus (a `title`
 * shows on hover only, after a delay, and never on focus). Hidden while the button's own
 * popover is open. Screen readers use the button's aria-label, so this is aria-hidden.
 */
export function IconTip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="group/tip relative inline-flex">
      {children}
      <span
        aria-hidden
        className="pointer-events-none absolute left-1/2 top-full z-50 mt-1.5 -translate-x-1/2 whitespace-nowrap rounded-md bg-stone-900 px-2 py-0.5 text-xs text-white opacity-0 transition-opacity delay-150 group-hover/tip:opacity-100 group-has-[:focus-visible]/tip:opacity-100 group-has-[[aria-expanded=true]]/tip:hidden dark:bg-stone-100 dark:text-stone-900"
      >
        {label}
      </span>
    </span>
  )
}
