import { readFile } from 'node:fs/promises'
import path from 'node:path'

export type AmenityType = 'water' | 'restroom'

export interface Amenity {
  type: AmenityType
  lat: number
  lng: number
  name?: string
}

export interface AmenityLookup {
  amenities: Amenity[]
  /** False when neither the local index nor Overpass could answer, so "none found" isn't trusted. */
  available: boolean
}

const AMENITIES_FILE = process.env.AMENITIES_FILE || path.join(process.cwd(), 'data', 'amenities.json')
const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter'
const OVERPASS_TIMEOUT_MS = 8000
const CACHE_TTL_MS = 1000 * 60 * 60 * 24
const MAX_CACHE_ENTRIES = 200
const NOT_PUBLIC = new Set(['private', 'no', 'customers', 'permit', 'delivery'])

let localIndex: Promise<Amenity[] | null> | null = null
const overpassCache = new Map<string, { expiresAt: number; value: Amenity[] }>()

/**
 * Public drinking water and restrooms within `radiusMeters` of a point.
 * Reads the index built by `npm run extract-amenities`; falls back to Overpass without it.
 */
export async function findAmenities(
  center: { lat: number; lng: number },
  radiusMeters: number
): Promise<AmenityLookup> {
  const local = await loadLocalIndex()
  if (local) {
    return { amenities: local.filter((a) => withinRadius(a, center, radiusMeters)), available: true }
  }
  const remote = await queryOverpass(center, radiusMeters)
  return remote ? { amenities: remote, available: true } : { amenities: [], available: false }
}

/** Like findAmenities, from the local index only (no Overpass); null without the index. */
export async function findLocalAmenities(
  center: { lat: number; lng: number },
  radiusMeters: number
): Promise<Amenity[] | null> {
  const local = await loadLocalIndex()
  return local ? local.filter((a) => withinRadius(a, center, radiusMeters)) : null
}

function loadLocalIndex(): Promise<Amenity[] | null> {
  // data/ ships with the API routes through outputFileTracingIncludes in next.config.ts.
  localIndex ??= readFile(/*turbopackIgnore: true*/ AMENITIES_FILE, 'utf8')
    .then((text) => {
      const { items } = JSON.parse(text) as { items: Array<[AmenityType, number, number, string?]> }
      return items.map(([type, lat, lng, name]) => ({ type, lat, lng, ...(name ? { name } : {}) }))
    })
    .catch(() => {
      console.warn(`[amenities] ${AMENITIES_FILE} not found; using Overpass. Run \`npm run extract-amenities\`.`)
      return null
    })
  return localIndex
}

async function queryOverpass(center: { lat: number; lng: number }, radiusMeters: number): Promise<Amenity[] | null> {
  // Round so nearby requests share a cache entry; pad the radius to cover the rounding.
  const lat = Number(center.lat.toFixed(2))
  const lng = Number(center.lng.toFixed(2))
  const radius = Math.ceil((radiusMeters + 1500) / 1000) * 1000
  const cacheKey = `${lat},${lng}|${radius}`
  const cached = overpassCache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) {
    return cached.value.filter((a) => withinRadius(a, center, radiusMeters))
  }

  const around = `(around:${radius},${lat},${lng})`
  const query = `[out:json][timeout:8];(nwr["amenity"="drinking_water"]${around};nwr["amenity"="toilets"]${around};);out center tags;`
  let elements: Array<{ lat?: number; lon?: number; center?: { lat: number; lon: number }; tags?: Record<string, string> }>
  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'runner-route/0.1' },
      body: new URLSearchParams({ data: query }).toString(),
      signal: AbortSignal.timeout(OVERPASS_TIMEOUT_MS),
    })
    if (!res.ok) {
      console.error(`[amenities] overpass ${res.status}`)
      return null
    }
    elements = ((await res.json()) as { elements?: typeof elements }).elements ?? []
  } catch (error) {
    console.error('[amenities] overpass request failed', error)
    return null
  }

  const amenities = elements.flatMap((el): Amenity[] => {
    const tags = el.tags ?? {}
    const point = el.center ?? (el.lat != null && el.lon != null ? { lat: el.lat, lon: el.lon } : null)
    if (!point || NOT_PUBLIC.has(tags.access ?? '')) return []
    const base = { lat: point.lat, lng: point.lon, ...(tags.name ? { name: tags.name } : {}) }
    const found: Amenity[] = []
    if (tags.amenity === 'drinking_water' || tags.drinking_water === 'yes') found.push({ type: 'water', ...base })
    if (tags.amenity === 'toilets') found.push({ type: 'restroom', ...base })
    return found
  })

  if (overpassCache.size >= MAX_CACHE_ENTRIES) overpassCache.delete(overpassCache.keys().next().value as string)
  overpassCache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value: amenities })
  return amenities.filter((a) => withinRadius(a, center, radiusMeters))
}

function withinRadius(point: { lat: number; lng: number }, center: { lat: number; lng: number }, meters: number) {
  const dLat = (point.lat - center.lat) * 111_320
  const dLng = (point.lng - center.lng) * 111_320 * Math.cos((center.lat * Math.PI) / 180)
  return dLat * dLat + dLng * dLng <= meters * meters
}
