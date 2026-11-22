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
 * Where to allow location on this device, as a sentence without its full stop. iOS blocks it in
 * two places, Settings for the whole browser and Safari for the site; neither has the icon at the
 * left of the address bar that computers and Android use.
 */
export function howToAllowLocation(device: Device = currentDevice()): string {
  const { userAgent, maxTouchPoints } = device
  // iPads ask for desktop pages and say "Macintosh"; only they have a touch screen.
  const ios = /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1)
  if (ios) {
    const phone = /iPhone|iPod/.test(userAgent) ? 'iPhone' : 'iPad'
    const other = IOS_BROWSERS.find(([pattern]) => pattern.test(userAgent))?.[1]
    if (other) {
      return `On your ${phone}, open Settings › Privacy & Security › Location Services, check it is on, and set ${other} to "While Using the App"`
    }
    return `On your ${phone}, open Settings › Privacy & Security › Location Services, check it is on, and set Safari Websites to "While Using the App". In Safari, also tap the page menu (aA) in the address bar › Website Settings › Location › Ask`
  }
  if (/Android/.test(userAgent)) {
    return "Tap the icon at the left of the address bar › Permissions › Location, and check location is on in your phone's settings"
  }
  return "Allow it in your browser's site settings (the icon at the left of the address bar)"
}

const NOT_SECURE = 'Location only works when the site is opened over https.'

/** The map button's message: the browser won't ask again once location is blocked. */
export function locationBlockedMessage(device: Device = currentDevice()): string {
  if (!device.secure) return NOT_SECURE
  return `Location is blocked for this site. ${howToAllowLocation(device)}. Then tap the location button again.`
}

/** The chat's message, which can also start from a place the runner names. */
export function locationBlockedChatMessage(device: Device = currentDevice()): string {
  const where = 'or say where to start (e.g., "starting from 123 Main St, Zionsville")'
  if (!device.secure) return `${NOT_SECURE} Open it that way and ask again, ${where}.`
  return `Location is blocked for this site, so I can't start from where you are. ${howToAllowLocation(device)}. Then ask again, ${where}.`
}

/** What to tell the runner when the browser gives no location. */
export function locateErrorMessage(code: number | 'unsupported', device: Device = currentDevice()): string {
  if (code === 'unsupported') return "This browser can't share your location."
  if (code === 1) return locationBlockedMessage(device)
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
