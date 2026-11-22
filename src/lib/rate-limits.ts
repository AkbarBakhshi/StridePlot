/**
 * How many requests one person (IP address) may make, per API route. Enforced by
 * `api-guard.ts` on the server and shown in Settings, so both read these numbers.
 * No server-only imports: the app bundles this file.
 */

export interface Limit {
  /** Requests allowed per window. */
  max: number
  windowSeconds: number
}

export const HOUR = 3600
export const DAY = 24 * HOUR

export const PER_CALLER = {
  /**
   * Every message: each is one Anthropic request. A run takes 4–6 (the request and a few
   * changes), a day of planning 10–20. Limits are per IP address, and phones on mobile
   * networks, offices and campuses share one, so this leaves room for several people.
   */
  parse: [
    { max: 20, windowSeconds: HOUR },
    { max: 50, windowSeconds: DAY },
  ],
  /** Planning routes: up to 160 GraphHopper calls each. Map actions ("Avoid this section") plan without a message. */
  generate: [
    { max: 25, windowSeconds: HOUR },
    { max: 60, windowSeconds: DAY },
  ],
  addStop: [{ max: 60, windowSeconds: HOUR }],
  geocode: [{ max: 40, windowSeconds: HOUR }],
  shareCreate: [{ max: 10, windowSeconds: HOUR }],
  shareRead: [{ max: 120, windowSeconds: HOUR }],
  valhallaRoute: [{ max: 20, windowSeconds: HOUR }],
} satisfies Record<string, Limit[]>

/** "30 an hour · 100 a day". */
export function describeLimits(limits: Limit[]): string {
  return limits
    .map(({ max, windowSeconds }) => `${max} ${windowSeconds === HOUR ? 'an hour' : windowSeconds === DAY ? 'a day' : `per ${Math.round(windowSeconds / 60)} min`}`)
    .join(' · ')
}
