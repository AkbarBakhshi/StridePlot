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
  /** Every message: each is one Anthropic request. */
  parse: [
    { max: 30, windowSeconds: HOUR },
    { max: 100, windowSeconds: DAY },
  ],
  /** Planning routes: up to 160 GraphHopper calls each. */
  generate: [
    { max: 40, windowSeconds: HOUR },
    { max: 150, windowSeconds: DAY },
  ],
  addStop: [{ max: 60, windowSeconds: HOUR }],
  geocode: [{ max: 40, windowSeconds: HOUR }],
  shareCreate: [{ max: 20, windowSeconds: HOUR }],
  shareRead: [{ max: 120, windowSeconds: HOUR }],
  valhallaRoute: [{ max: 20, windowSeconds: HOUR }],
} satisfies Record<string, Limit[]>

/** "30 an hour · 100 a day". */
export function describeLimits(limits: Limit[]): string {
  return limits
    .map(({ max, windowSeconds }) => `${max} ${windowSeconds === HOUR ? 'an hour' : windowSeconds === DAY ? 'a day' : `per ${Math.round(windowSeconds / 60)} min`}`)
    .join(' · ')
}
