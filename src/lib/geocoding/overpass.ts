import { roadNameCore, routeNumber } from '../road-names'
import { findLocalNamedLines, loadNamedLines } from './named-lines'

const OVERPASS_URL = process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter'
const SEARCH_RADIUS_METERS = 12000
const REQUEST_TIMEOUT_MS = 15000
const CACHE_TTL_MS = 1000 * 60 * 60 * 24
const MAX_CACHE_ENTRIES = 500

export interface NamedLines {
  /** OSM names that matched the query */
  matched_names: string[]
  /** Way geometries as [lng, lat] lines */
  lines: [number, number][][]
  bbox: [number, number, number, number]
  /** Point on the lines nearest to the search center, as { lat, lng } */
  nearest: { lat: number; lng: number }
}

interface OverpassWay {
  type: 'way'
  tags?: Record<string, string>
  geometry?: Array<{ lat: number; lon: number }>
}

const cache = new Map<string, { expiresAt: number; value: NamedLines | null }>()

/**
 * Find OSM ways (roads/trails, and optionally waterways) matching a name near a point.
 * Used to turn "avoid Range Line Road" or "stay near the Monon Trail" into real geometry.
 * Reads the local extract when it exists (npm run extract-osm-data), else asks Overpass.
 */
export async function findNamedLines(
  name: string,
  near: { lat: number; lng: number },
  options: { includeWaterways?: boolean } = {}
): Promise<NamedLines | null> {
  const cacheKey = `${name.toLowerCase()}|${near.lat.toFixed(2)},${near.lng.toFixed(2)}|${options.includeWaterways ? 'w' : ''}`
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const local = await loadNamedLines()
  const value = local
    ? withExtent(findLocalNamedLines(local, name, near, SEARCH_RADIUS_METERS, options.includeWaterways ?? false), near)
    : await queryOverpass(name, near, options.includeWaterways ?? false)

  if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string)
  cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value })
  return value
}

async function queryOverpass(
  name: string,
  near: { lat: number; lng: number },
  includeWaterways: boolean
): Promise<NamedLines | null> {
  const number = routeNumber(name)
  const core = roadNameCore(name)
  if (!number && !core) return null

  const around = `(around:${SEARCH_RADIUS_METERS},${near.lat},${near.lng})`
  const keyFilter = includeWaterways ? '[~"^(highway|waterway)$"~"."]' : '["highway"]'
  const filter = number
    ? `["ref"~"(^|[^0-9])${number}([^0-9]|$)",i]`
    : `["name"~"${overpassNamePattern(core)}",i]`
  const query = `[out:json][timeout:15];way${keyFilter}${filter}${around};out geom;`

  let elements: OverpassWay[]
  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'runner-route/0.1' },
      body: new URLSearchParams({ data: query }).toString(),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    })
    if (!res.ok) {
      console.error(`[overpass] ${res.status} for "${name}"`)
      return null
    }
    elements = ((await res.json()) as { elements?: OverpassWay[] }).elements ?? []
  } catch (error) {
    console.error(`[overpass] request failed for "${name}"`, error)
    return null
  }

  const matches = elements.filter((el) => {
    if (el.type !== 'way' || !el.geometry || el.geometry.length < 2) return false
    if (number) return true
    return roadNameCore(el.tags?.name ?? '') === core
  })
  if (matches.length === 0) return null

  return withExtent(
    {
      matched_names: [...new Set(matches.map((el) => el.tags?.name ?? el.tags?.ref ?? name))],
      lines: matches.map((el) => el.geometry!.map((p) => [p.lon, p.lat] as [number, number])),
    },
    near
  )
}

function withExtent(
  found: { matched_names: string[]; lines: [number, number][][] } | null,
  near: { lat: number; lng: number }
): NamedLines | null {
  if (!found) return null
  const { lines } = found
  const bbox: [number, number, number, number] = [Infinity, Infinity, -Infinity, -Infinity]
  let nearest = { lat: lines[0][0][1], lng: lines[0][0][0] }
  let nearestDist = Infinity
  for (const line of lines) {
    for (const [lng, lat] of line) {
      bbox[0] = Math.min(bbox[0], lng)
      bbox[1] = Math.min(bbox[1], lat)
      bbox[2] = Math.max(bbox[2], lng)
      bbox[3] = Math.max(bbox[3], lat)
      const d = (lat - near.lat) ** 2 + ((lng - near.lng) * Math.cos((near.lat * Math.PI) / 180)) ** 2
      if (d < nearestDist) {
        nearestDist = d
        nearest = { lat, lng }
      }
    }
  }

  return { matched_names: found.matched_names, lines, bbox, nearest }
}

/** Letters of the core with optional spaces/hyphens between them, so "rangeline" matches "Range Line" and "Rangeline". */
function overpassNamePattern(core: string): string {
  return core
    .split('')
    .map((ch) => ch.replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .join('[ -]?')
}
