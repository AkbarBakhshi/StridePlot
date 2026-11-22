/**
 * Where the phone's bottom sheet settles after the runner drags its handle: the stop nearest
 * where a flick would carry it, so a quick flick down closes it even from a short drag.
 */

export type SheetSnap = 'collapsed' | 'half' | 'full'

/** How far ahead a flick carries the sheet, in ms of its release speed. */
const FLICK_MS = 180

/**
 * @param height the sheet's height when let go (px)
 * @param velocity how fast the finger was moving, px/ms; positive is downward (the sheet shrinking)
 * @param heights the height of each stop (px)
 */
export function settleSheet(height: number, velocity: number, heights: Record<SheetSnap, number>): SheetSnap {
  const projected = height - velocity * FLICK_MS
  let best: SheetSnap = 'collapsed'
  for (const snap of ['collapsed', 'half', 'full'] as const) {
    if (Math.abs(heights[snap] - projected) < Math.abs(heights[best] - projected)) best = snap
  }
  return best
}

/** The open heights in px, matching the CSS in `AppShell` (`SHEET_HEIGHTS`). */
export function openSheetHeights(viewportHeight: number, rem = 16): { half: number; full: number } {
  return {
    half: Math.max(0.5 * viewportHeight, Math.min(26 * rem, 0.7 * viewportHeight)),
    full: 0.85 * viewportHeight,
  }
}
