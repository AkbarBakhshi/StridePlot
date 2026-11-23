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

export interface Device {
  userAgent: string
  maxTouchPoints: number
  /** Location only works on https (or localhost); a phone on the dev server's LAN address gets none. */
  secure: boolean
}

function currentDevice(): Device {
  if (typeof navigator === 'undefined') return { userAgent: '', maxTouchPoints: 0, secure: true }
  return {
    userAgent: navigator.userAgent,
    maxTouchPoints: navigator.maxTouchPoints ?? 0,
    secure: typeof window === 'undefined' || window.isSecureContext !== false,
  }
}

/** The iOS browsers that show up under their own name in Location Services. */
const IOS_BROWSERS: Array<[RegExp, string]> = [
  [/CriOS/, 'Chrome'],
  [/FxiOS/, 'Firefox'],
  [/EdgiOS/, 'Edge'],
]

/**
 * Where to turn location back on, for this device, in a sentence or two. Shown only when the
 * runner asks ("How to turn it on"): a web page can't open the phone's settings, and once
 * location is blocked the browser won't show its prompt again.
 */
export function howToAllowLocation(device: Device = currentDevice()): string {
  const { userAgent, maxTouchPoints } = device
  // iPads ask for desktop pages and say "Macintosh"; only they have a touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  if (ios) {
    const other = IOS_BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1]
    if (other) return `In Settings › Privacy & Security › Location Services › ${other}, choose "While Using the App".`
    return 'In Safari, tap aA in the address bar › Website Settings › Location › Allow. If it already says Allow: Settings › Privacy & Security › Location Services › Safari Websites › "While Using the App".'
  }
  if (/Android/.test(userAgent)) return 'Tap the icon left of the address bar › Permissions › Location › Allow.'
  return 'Click the icon left of the address bar and allow Location.'
}

/** A short message, with the steps to fix it kept for a "How to turn it on" link. */
export interface LocateNotice {
  text: string
  help?: string
}

/** What the map says when the browser gives no location. */
export function locateErrorMessage(code: number | 'unsupported', device: Device = currentDevice()): LocateNotice {
  if (code === 'unsupported') return { text: "This browser can't share your location." }
  if (code === 1) {
    if (!device.secure) return { text: 'Location only works on the https address.' }
    return { text: 'Location is off for this site.', help: howToAllowLocation(device) }
  }
  return { text: "Couldn't find you just now. Try again in a moment." }
}

/** The chat's message: it can start from a place the runner names instead. */
export function locationBlockedChatMessage(): string {
  return "I can't see your location, so tell me where to start (e.g., \"from Carmel High School\")."
}
