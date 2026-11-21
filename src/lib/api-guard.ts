import { NextResponse } from 'next/server'
import { Ratelimit } from '@upstash/ratelimit'
import { Redis } from '@upstash/redis'

/**
 * Rate limits and size caps for the API routes (review item A-01). Each route allows so many
 * requests per caller per window, and the routes that spend money (the Anthropic parser) or
 * load the routing server also have a daily cap for everyone together.
 *
 * Counts live in Upstash Redis when it is configured (UPSTASH_REDIS_REST_URL / _TOKEN, or the
 * KV_REST_API_URL / _TOKEN names the Vercel integration sets), so they hold across serverless
 * instances. Without it they live in this process's memory: fine on one server or in
 * development, only per-instance on Vercel.
 *
 * On in production, off in development unless RATE_LIMIT=on; RATE_LIMIT=off turns them off.
 */

export interface Limit {
  /** Requests allowed per window. */
  max: number
  windowSeconds: number
}

export interface RouteLimits {
  /** Names the counters, e.g. "parse". */
  name: string
  /** Per caller (IP address). */
  perCaller: Limit[]
  /** For everyone together: the spend and load guard. */
  overall?: Limit[]
  /** Largest request body accepted, in bytes. */
  maxBodyBytes: number
}

const HOUR = 3600
const DAY = 24 * HOUR

const daily = (env: string | undefined, fallback: number) => {
  const value = Number(env)
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : fallback
}

/** Limits per route. The daily caps for everyone can be set with PARSE_DAILY_LIMIT and ROUTE_DAILY_LIMIT. */
export const LIMITS = {
  /** Each call is one Anthropic request. */
  parse: {
    name: 'parse',
    perCaller: [
      { max: 30, windowSeconds: HOUR },
      { max: 100, windowSeconds: DAY },
    ],
    overall: [{ max: daily(process.env.PARSE_DAILY_LIMIT, 2000), windowSeconds: DAY }],
    maxBodyBytes: 100_000,
  },
  /** Up to 160 GraphHopper calls each. */
  generate: {
    name: 'generate',
    perCaller: [
      { max: 40, windowSeconds: HOUR },
      { max: 150, windowSeconds: DAY },
    ],
    overall: [{ max: daily(process.env.ROUTE_DAILY_LIMIT, 3000), windowSeconds: DAY }],
    maxBodyBytes: 1_000_000,
  },
  /** A handful of GraphHopper calls; the body carries the whole route. */
  addStop: { name: 'add-stop', perCaller: [{ max: 60, windowSeconds: HOUR }], maxBodyBytes: 2_000_000 },
  /** Mapbox lookups. */
  geocode: { name: 'geocode', perCaller: [{ max: 40, windowSeconds: HOUR }], maxBodyBytes: 100_000 },
  shareCreate: { name: 'share-create', perCaller: [{ max: 20, windowSeconds: HOUR }], maxBodyBytes: 2_000_000 },
  shareRead: { name: 'share-read', perCaller: [{ max: 120, windowSeconds: HOUR }], maxBodyBytes: 0 },
  /** The Valhalla route endpoint, kept for comparison. */
  valhallaRoute: { name: 'valhalla-route', perCaller: [{ max: 20, windowSeconds: HOUR }], maxBodyBytes: 100_000 },
} satisfies Record<string, RouteLimits>

export function rateLimitsEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  if (env.RATE_LIMIT === 'off') return false
  if (env.RATE_LIMIT === 'on') return true
  return env.NODE_ENV === 'production'
}

/** The caller's address as the platform reports it (Vercel sets both headers; a client can't). */
export function clientKey(headers: Headers): string {
  const forwarded = headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  return headers.get('x-real-ip')?.trim() || forwarded || 'local'
}

// ---------------------------------------------------------------------------
// Counters

interface Counter {
  /** Counts one request; says whether it is within the limit and when the window resets. */
  hit(key: string, limit: Limit): Promise<{ ok: boolean; resetAt: number }>
}

/** Fixed windows in this process. Also what the tests use. */
export function memoryCounter(now: () => number = Date.now): Counter {
  const windows = new Map<string, { count: number; resetAt: number }>()
  return {
    async hit(key, { max, windowSeconds }) {
      const at = now()
      if (windows.size > 10_000) {
        for (const [k, w] of windows) if (w.resetAt <= at) windows.delete(k)
      }
      const id = `${key}:${windowSeconds}`
      let window = windows.get(id)
      if (!window || window.resetAt <= at) {
        window = { count: 0, resetAt: at + windowSeconds * 1000 }
        windows.set(id, window)
      }
      window.count++
      return { ok: window.count <= max, resetAt: window.resetAt }
    },
  }
}

function upstashCounter(redis: Redis): Counter {
  const limiters = new Map<string, Ratelimit>()
  return {
    async hit(key, { max, windowSeconds }) {
      const id = `${max}/${windowSeconds}`
      let limiter = limiters.get(id)
      if (!limiter) {
        limiter = new Ratelimit({
          redis,
          limiter: Ratelimit.slidingWindow(max, `${windowSeconds} s`),
          // One prefix per window, so an hourly and a daily count for the same caller don't share keys.
          prefix: `strideplot:rl:${id}`,
        })
        limiters.set(id, limiter)
      }
      const result = await limiter.limit(key)
      return { ok: result.success, resetAt: result.reset }
    },
  }
}

let counter: Counter | null = null

function sharedCounter(): Counter {
  if (counter) return counter
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN
  if (url && token) {
    counter = upstashCounter(new Redis({ url, token }))
  } else {
    if (process.env.NODE_ENV === 'production') {
      console.warn('[api-guard] No Upstash Redis configured: rate limits apply per server instance only.')
    }
    counter = memoryCounter()
  }
  return counter
}

// ---------------------------------------------------------------------------
// Checks

export interface LimitHit {
  /** Whose limit: this caller's, or everyone's for the day. */
  scope: 'caller' | 'overall'
  retryAfterSeconds: number
}

/** Counts this request against the route's limits; the first limit it is over, or null. */
export async function checkLimits(
  limits: RouteLimits,
  caller: string,
  counts: Counter = sharedCounter(),
  now: number = Date.now()
): Promise<LimitHit | null> {
  const checks = [
    ...limits.perCaller.map((limit) => ({ limit, key: `${limits.name}:ip:${caller}`, scope: 'caller' as const })),
    ...(limits.overall ?? []).map((limit) => ({ limit, key: `${limits.name}:all`, scope: 'overall' as const })),
  ]
  for (const { limit, key, scope } of checks) {
    const { ok, resetAt } = await counts.hit(key, limit)
    if (!ok) return { scope, retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)) }
  }
  return null
}

function waitText(seconds: number): string {
  if (seconds < 90) return 'a minute'
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 60) return `${minutes} minutes`
  const hours = Math.round(minutes / 60)
  return hours === 1 ? 'an hour' : `${hours} hours`
}

/** What the runner sees. Words like "parse" or a status code would be replaced by a generic message in the app. */
export function limitMessage(hit: LimitHit): string {
  return hit.scope === 'overall'
    ? 'StridePlot has reached its limit for today. Please try again tomorrow.'
    : `You've sent a lot of requests in a short time. Please try again in ${waitText(hit.retryAfterSeconds)}.`
}

/**
 * Rate limits for a route handler. Returns the 429 response to send, or null to go on.
 * Limit errors carry both `success: false` and `error`, which every caller in the app reads.
 */
export async function guardRequest(request: Request, limits: RouteLimits): Promise<NextResponse | null> {
  if (!rateLimitsEnabled()) return null
  let hit: LimitHit | null
  try {
    hit = await checkLimits(limits, clientKey(request.headers))
  } catch (error) {
    // A counter that can't be reached shouldn't take the site down with it.
    console.error('[api-guard] rate limit check failed', error)
    return null
  }
  if (!hit) return null
  return NextResponse.json(
    { success: false, error: limitMessage(hit), rate_limited: true },
    { status: 429, headers: { 'Retry-After': String(hit.retryAfterSeconds) } }
  )
}

/**
 * The request's JSON body, if it's no larger than the route allows. Otherwise the response to
 * send: 413 when too large, 400 when not JSON.
 */
export async function readJsonBody<T>(
  request: Request,
  limits: Pick<RouteLimits, 'maxBodyBytes'>
): Promise<{ body: T } | { response: NextResponse }> {
  const tooLarge = () =>
    NextResponse.json({ success: false, error: 'That request is too large.' }, { status: 413 })
  const declared = Number(request.headers.get('content-length'))
  if (Number.isFinite(declared) && declared > limits.maxBodyBytes) return { response: tooLarge() }
  const text = await request.text()
  if (new TextEncoder().encode(text).length > limits.maxBodyBytes) return { response: tooLarge() }
  try {
    return { body: JSON.parse(text) as T }
  } catch {
    return { response: NextResponse.json({ success: false, error: 'Invalid JSON' }, { status: 400 }) }
  }
}
