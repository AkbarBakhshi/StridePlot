import type { Redis } from '@upstash/redis'
import type { LiveRoute, ParsedRouteRequest } from './types'
import type { SavedRouteRequest } from './chat-history'
import { getRedis, REDIS_PREFIX } from './redis'

/**
 * Share links (review item F-05). A shared route is stored under a random id and expires after
 * SHARE_TTL_DAYS (default 30). In Upstash Redis when it is configured, so links survive
 * deploys and work whichever serverless instance answers; otherwise in this process's memory,
 * which is enough for one server or development.
 */

const DAY_SECONDS = 24 * 60 * 60
const DEFAULT_TTL_DAYS = 30
/** Memory only: how many links to keep before dropping the oldest. */
const MAX_MEMORY_ROUTES = 200
/** More than any real route has; keeps a crafted payload from being drawn. */
const MAX_FEATURES = 5000
const MAX_MILES = 200

/**
 * A shared route, and the request behind it when the sharer had one: with it, the person who
 * opens the link can refine the route ("make it longer") as if they had asked for it.
 */
export interface SharedRoute {
  route: LiveRoute
  parsed?: ParsedRouteRequest | null
  request?: SavedRouteRequest | null
}

export interface ShareStore {
  save(id: string, shared: SharedRoute, ttlSeconds: number): Promise<void>
  load(id: string): Promise<SharedRoute | null>
}

/** Entries saved before the request travelled with the route are the route alone. */
function asShared(value: unknown): SharedRoute | null {
  if (!value || typeof value !== 'object') return null
  return 'route' in value ? (value as SharedRoute) : { route: value as LiveRoute }
}

export function shareTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const days = Number(env.SHARE_TTL_DAYS)
  return Math.round((Number.isFinite(days) && days > 0 ? days : DEFAULT_TTL_DAYS) * DAY_SECONDS)
}

/** Links in this process: lost on restart and not shared between instances. Also what the tests use. */
export function memoryShareStore(now: () => number = Date.now, maxRoutes = MAX_MEMORY_ROUTES): ShareStore {
  const routes = new Map<string, { shared: SharedRoute; expiresAt: number }>()
  return {
    async save(id, shared, ttlSeconds) {
      const at = now()
      for (const [key, entry] of routes) if (entry.expiresAt <= at) routes.delete(key)
      routes.set(id, { shared, expiresAt: at + ttlSeconds * 1000 })
      // Maps keep insertion order: the first keys are the oldest.
      for (const key of routes.keys()) {
        if (routes.size <= maxRoutes) break
        routes.delete(key)
      }
    },
    async load(id) {
      const entry = routes.get(id)
      if (!entry) return null
      if (entry.expiresAt <= now()) {
        routes.delete(id)
        return null
      }
      return entry.shared
    },
  }
}

function redisShareStore(redis: Redis): ShareStore {
  const key = (id: string) => `${REDIS_PREFIX}:share:${id}`
  return {
    async save(id, shared, ttlSeconds) {
      await redis.set(key(id), shared, { ex: ttlSeconds })
    },
    async load(id) {
      return asShared(await redis.get<unknown>(key(id)))
    },
  }
}

declare global {
  var __strideplotShareStore: ShareStore | undefined
}

function defaultStore(): ShareStore {
  // On globalThis so development's module reloads keep the links made so far.
  if (globalThis.__strideplotShareStore) return globalThis.__strideplotShareStore
  const redis = getRedis()
  if (!redis && process.env.NODE_ENV === 'production') {
    console.warn('[share] No Upstash Redis configured: share links live in server memory and die on restart.')
  }
  globalThis.__strideplotShareStore = redis ? redisShareStore(redis) : memoryShareStore()
  return globalThis.__strideplotShareStore
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Whether `id` could be a share id at all; anything else isn't looked up. */
export function isShareId(id: string): boolean {
  return ID_PATTERN.test(id)
}

export async function saveSharedRoute(shared: SharedRoute, store: ShareStore = defaultStore()): Promise<string> {
  const id = crypto.randomUUID()
  await store.save(id, shared, shareTtlSeconds())
  return id
}

export async function getSharedRoute(id: string, store: ShareStore = defaultStore()): Promise<SharedRoute | null> {
  if (!isShareId(id)) return null
  return asShared(await store.load(id))
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
const isPosition = (value: unknown) => Array.isArray(value) && value.length >= 2 && value.every(isNumber)

/**
 * Whether a posted route is one this app could have made, so a share link can't carry
 * arbitrary JSON: the fields the map and the card read, a bounded set of line features, and
 * numbers where numbers belong. Size is capped before this, by the route's body limit.
 */
export function isShareableRoute(value: unknown): value is LiveRoute {
  if (!value || typeof value !== 'object') return false
  const route = value as Partial<LiveRoute>
  if (typeof route.id !== 'string' || route.id.length > 200) return false
  if (!isNumber(route.distance_miles) || route.distance_miles <= 0 || route.distance_miles > MAX_MILES) return false
  if (!isNumber(route.estimated_minutes) || typeof route.summary !== 'string') return false
  if (!Array.isArray(route.bbox) || route.bbox.length !== 4 || !route.bbox.every(isNumber)) return false
  if (!Array.isArray(route.waypoints_used) || !route.waypoints_used.every(isPosition)) return false
  const geojson = route.geojson
  if (!geojson || geojson.type !== 'FeatureCollection' || !Array.isArray(geojson.features)) return false
  if (geojson.features.length === 0 || geojson.features.length > MAX_FEATURES) return false
  return geojson.features.every(
    (feature) =>
      feature?.type === 'Feature' &&
      feature.geometry?.type === 'LineString' &&
      Array.isArray(feature.geometry.coordinates) &&
      feature.geometry.coordinates.every(isPosition)
  )
}

/** Longest text allowed anywhere in a shared request: names, addresses, the interpretation. */
const MAX_TEXT = 2000
const MAX_LIST = 50

/** Every string in a value is short and it isn't deeply nested: no room to smuggle a payload. */
function isPlainData(value: unknown, depth = 0): boolean {
  if (depth > 8) return false
  if (value == null || typeof value === 'boolean' || isNumber(value)) return true
  if (typeof value === 'string') return value.length <= MAX_TEXT
  if (Array.isArray(value)) return value.length <= 5000 && value.every((item) => isPlainData(item, depth + 1))
  if (typeof value === 'object') return Object.values(value).every((item) => isPlainData(item, depth + 1))
  return false
}

const isPoint = (value: unknown): value is { lat: number; lng: number } =>
  !!value && typeof value === 'object' && isNumber((value as { lat?: unknown }).lat) && isNumber((value as { lng?: unknown }).lng)

/**
 * Whether the parsed request sent with a shared route looks like one the parser made. It goes
 * back to the parser when the person who opens the link asks for a change.
 */
export function isShareableParsed(value: unknown): value is ParsedRouteRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const parsed = value as Partial<ParsedRouteRequest>
  if (!parsed.start_location || typeof parsed.start_location !== 'object') return false
  if (parsed.distance != null && typeof parsed.distance !== 'object') return false
  return isPlainData(value)
}

/** Whether the start and places sent with a shared route are usable for routing again. */
export function isShareableRequest(value: unknown): value is SavedRouteRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const request = value as Partial<SavedRouteRequest>
  if (!isPoint(request.start)) return false
  if (request.start_name != null && typeof request.start_name !== 'string') return false
  if (request.interpretation != null && typeof request.interpretation !== 'string') return false
  if (request.end != null && !isPoint(request.end)) return false
  const geo = request.geocoded_constraints
  if (!geo || typeof geo !== 'object') return false
  for (const list of [geo.include_places, geo.avoid_places, geo.avoid_roads, geo.stay_near]) {
    if (list != null && (!Array.isArray(list) || list.length > MAX_LIST)) return false
  }
  return isPlainData(value)
}
