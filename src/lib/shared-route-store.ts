import type { Redis } from '@upstash/redis'
import type { LiveRoute } from './types'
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

export interface ShareStore {
  save(id: string, route: LiveRoute, ttlSeconds: number): Promise<void>
  load(id: string): Promise<LiveRoute | null>
}

export function shareTtlSeconds(env: NodeJS.ProcessEnv = process.env): number {
  const days = Number(env.SHARE_TTL_DAYS)
  return Math.round((Number.isFinite(days) && days > 0 ? days : DEFAULT_TTL_DAYS) * DAY_SECONDS)
}

/** Links in this process: lost on restart and not shared between instances. Also what the tests use. */
export function memoryShareStore(now: () => number = Date.now, maxRoutes = MAX_MEMORY_ROUTES): ShareStore {
  const routes = new Map<string, { route: LiveRoute; expiresAt: number }>()
  return {
    async save(id, route, ttlSeconds) {
      const at = now()
      for (const [key, entry] of routes) if (entry.expiresAt <= at) routes.delete(key)
      routes.set(id, { route, expiresAt: at + ttlSeconds * 1000 })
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
      return entry.route
    },
  }
}

function redisShareStore(redis: Redis): ShareStore {
  const key = (id: string) => `${REDIS_PREFIX}:share:${id}`
  return {
    async save(id, route, ttlSeconds) {
      await redis.set(key(id), route, { ex: ttlSeconds })
    },
    async load(id) {
      return (await redis.get<LiveRoute>(key(id))) ?? null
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

export async function saveSharedRoute(route: LiveRoute, store: ShareStore = defaultStore()): Promise<string> {
  const id = crypto.randomUUID()
  await store.save(id, route, shareTtlSeconds())
  return id
}

export async function getSharedRoute(id: string, store: ShareStore = defaultStore()): Promise<LiveRoute | null> {
  if (!isShareId(id)) return null
  return store.load(id)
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
