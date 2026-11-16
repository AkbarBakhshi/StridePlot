import { useSyncExternalStore } from 'react'

/** Tailwind's `lg` breakpoint: sidebar layout at or above it, bottom sheet below. */
const DESKTOP_QUERY = '(min-width: 1024px)'

function subscribe(onChange: () => void): () => void {
  const media = window.matchMedia(DESKTOP_QUERY)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}

/**
 * Whether the viewport is desktop-sized; null on the server and during hydration, when it
 * isn't known yet. Lets the app mount one layout (and one map) instead of hiding one with CSS.
 */
export function useIsDesktop(): boolean | null {
  return useSyncExternalStore<boolean | null>(
    subscribe,
    () => window.matchMedia(DESKTOP_QUERY).matches,
    () => null
  )
}
