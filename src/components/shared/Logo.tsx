import { useId } from 'react'

/** The app mark: a winding route from a start dot to a pin, on a deep teal tile. */
export function LogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  const gradient = useId()
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden>
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1f6b61" />
          <stop offset="1" stopColor="#0a3732" />
        </linearGradient>
      </defs>
      <rect width="40" height="40" rx="9" fill={`url(#${gradient})`} />
      <circle cx="11.5" cy="10.5" r="3.6" fill="#f4f2e6" />
      <path
        d="M13.5 16.2c5-1 13.5-1.6 15.2.9 1.8 2.7-6.7 3.6-11.6 5.1-4.6 1.4-7.7 3.4-7 5.8.5 1.8 3.6 2 8.2 2h4.6"
        fill="none"
        stroke="#f4f2e6"
        strokeWidth="2.3"
        strokeLinecap="round"
      />
      <path d="M29 21.6a4.8 4.8 0 0 1 4.8 4.8c0 3.4-4.8 8.1-4.8 8.1s-4.8-4.7-4.8-8.1a4.8 4.8 0 0 1 4.8-4.8z" fill="#f4f2e6" />
      <circle cx="29" cy="26.4" r="1.8" fill="#0d4640" />
    </svg>
  )
}

/**
 * Mark, name and a one-line subtitle, as live text so it stays sharp and follows the theme.
 * `compact` (the phone sheet, where the header buttons leave little room) drops the subtitle
 * and shrinks the mark so the name fits whole.
 */
export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={compact ? 'flex min-w-0 items-center gap-2' : 'flex min-w-0 items-center gap-2.5'}>
      <LogoMark className={compact ? 'h-7 w-7 shrink-0' : 'h-9 w-9 shrink-0'} />
      <div className="min-w-0 leading-tight">
        <p
          className={
            compact
              ? 'whitespace-nowrap text-[0.95rem] font-semibold tracking-tight text-[#0a3732] dark:text-stone-50'
              : 'truncate text-[1.05rem] font-semibold tracking-tight text-[#0a3732] dark:text-stone-50'
          }
        >
          StridePlot
        </p>
        {!compact && <p className="truncate text-xs text-stone-500 dark:text-stone-400">Say it. Run it.</p>}
      </div>
    </div>
  )
}
