/**
 * The runner's own location, as the browser reports it. The map's "Show my location" button,
 * the map's first visit and a chat request "from my current location" all find it the same way
 * and share it through the store (`userLocation` in `store.ts`), so the browser is asked once.
 */

export interface UserLocation {
  lat: number
  lng: number
  /** Place name from reverse geocoding, once something has looked it up. */
  name: string | null
  /** When the browser reported it (ms). */
  at: number
}

/** How long a found location counts as where the runner is: runners plan at home, then go. */
export const LOCATION_FRESH_MS = 15 * 60 * 1000

export function isFreshLocation(location: UserLocation | null, now = Date.now()): location is UserLocation {
  return location !== null && now - location.at < LOCATION_FRESH_MS
}

/** Where the runner allows it, the same in every browser that has the permission prompt. */
const HOW_TO_ALLOW =
  "Allow it in your browser's site settings (on a computer, the icon at the left of the address bar)"

/** The map button's message: the browser won't ask again once location is blocked. */
export const LOCATION_BLOCKED = `Location is blocked for this site. ${HOW_TO_ALLOW}, then tap the location button again.`

/** The chat's message, which can also start from a place the runner names. */
export const LOCATION_BLOCKED_CHAT = `Location is blocked for this site, so I can't start from where you are. ${HOW_TO_ALLOW} and ask again, or say where to start (e.g., "starting from 123 Main St, Zionsville").`

/** What to tell the runner when the browser gives no location. */
export function locateErrorMessage(code: number | 'unsupported'): string {
  if (code === 'unsupported') return "This browser can't share your location."
  if (code === 1) return LOCATION_BLOCKED
  return "Couldn't find your location just now. Check that location services are on, then try again."
}

/** Whether the browser has blocked location for this site; false when it can't say. */
export async function locationBlocked(): Promise<boolean> {
  try {
    const { state } = await navigator.permissions.query({ name: 'geolocation' })
    return state === 'denied'
  } catch {
    // No permissions API (older Safari): just ask.
    return false
  }
}
