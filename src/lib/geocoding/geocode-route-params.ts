import { geocodeText } from './mapbox-geocoder'
import { findNamedLines } from './overpass'
import { isCovered, outsideCoverageMessage } from '../coverage'
import type {
  ParsedRouteRequest,
  GeocodedRouteParams,
  GeocodedLocation,
  GeocodedPlace,
  GeocodedRoad,
  FailedGeocode,
} from '../types'

// Default proximity: Zionsville, IN [lng, lat]
const DEFAULT_PROXIMITY: [number, number] = [-86.2622, 39.9511]

const PLACE_TYPES = ['poi', 'neighborhood', 'place', 'locality']

export interface GeocodeParamsOptions {
  home_lat?: number
  home_lng?: number
  /** The runner's saved home, used for a start of type "home". */
  saved_home?: { lat: number; lng: number; name?: string } | null
  /** Where to bias place searches when the runner's location isn't known (the map's centre). */
  proximity?: { lat: number; lng: number } | null
}

/**
 * A named start may be far from the runner ("downtown Indianapolis" from Fort Wayne), so if
 * nothing matches nearby, accept a distant result — but only a close name match, so a typo
 * can't land the runner in another country. One outside the map is still returned, so the
 * runner hears that it's out of coverage rather than not found.
 */
async function geocodeStart(
  query: string,
  proximity: [number, number],
  types: string[]
): Promise<GeocodedLocation | null> {
  const nearby = await geocodeText(query, proximity, types)
  if (nearby) return nearby
  const distant = await geocodeText(query, proximity, types, Infinity)
  return distant?.confidence === 'high' ? distant : null
}

/**
 * Takes parsed route params and geocodes all location references.
 * Returns the original parsed params unchanged plus a geocoded overlay.
 */
export async function geocodeRouteParams(
  parsed: ParsedRouteRequest,
  options?: GeocodeParamsOptions
): Promise<GeocodedRouteParams> {
  const failed: FailedGeocode[] = []

  const proximity: [number, number] =
    options?.home_lng != null && options?.home_lat != null
      ? [options.home_lng, options.home_lat]
      : options?.proximity
        ? [options.proximity.lng, options.proximity.lat]
        : DEFAULT_PROXIMITY

  // --- 1. Geocode start location ---
  let start: GeocodedLocation | null = null
  const { start_location } = parsed

  if (start_location.type === 'home' && options?.saved_home) {
    start = {
      lat: options.saved_home.lat,
      lng: options.saved_home.lng,
      display_name: options.saved_home.name ?? 'home',
      confidence: 'high',
      raw_query: 'home',
    }
  } else if (start_location.type === 'current' || start_location.type === 'home') {
    if (options?.home_lat != null && options?.home_lng != null) {
      start = {
        lat: options.home_lat,
        lng: options.home_lng,
        display_name: 'Current location',
        confidence: 'high',
        raw_query: 'current',
      }
    }
    // If no stored home location, leave start as null so the client
    // can request browser geolocation and ask the user directly.
  } else if (start_location.type === 'address' && start_location.address) {
    start = await geocodeStart(start_location.address, proximity, ['address', 'poi', 'place'])
    if (!start) {
      failed.push({ raw_text: start_location.address, reason: 'Address not found' })
    }
  } else if (start_location.type === 'named_place' && start_location.place_name) {
    start = await geocodeStart(start_location.place_name, proximity, PLACE_TYPES)
    if (!start) {
      failed.push({ raw_text: start_location.place_name, reason: 'Place not found' })
    }
  }

  // No route can be built outside the map, so don't spend lookups on the rest of the request.
  const outside =
    start != null ? (await isCovered(start.lat, start.lng)) === false : false
  if (start && outside) {
    return {
      parsed,
      start,
      end: null,
      geocoded_constraints: { include_places: [], avoid_places: [], avoid_roads: [], stay_near: [] },
      failed_geocodes: failed,
      coverage_error: outsideCoverageMessage(
        start.raw_query === 'current'
          ? 'Your location'
          : start.raw_query === 'home'
            ? 'Your home'
            : `"${start.display_name.split(',')[0]}"`
      ),
    }
  }

  const routeProximity: [number, number] = start
    ? [start.lng, start.lat]
    : proximity
  const near = { lat: routeProximity[1], lng: routeProximity[0] }

  // --- 2. Geocode named constraints (in parallel) ---
  const { constraints } = parsed

  const geocodePlaces = (names: string[], types?: string[]) =>
    Promise.all(
      names.map(async (name): Promise<GeocodedPlace | null> => {
        const location = await geocodeText(name, routeProximity, types)
        if (!location) failed.push({ raw_text: name, reason: 'Place not found' })
        return location ? { name, location } : null
      })
    )

  const geocodeStayNear = Promise.all(
    constraints.stay_near.map(async (name): Promise<GeocodedPlace | null> => {
      const [location, lines] = await Promise.all([
        geocodeText(name, routeProximity, PLACE_TYPES),
        findNamedLines(name, near, { includeWaterways: true }),
      ])
      if (lines) {
        return {
          name,
          location: {
            lat: lines.nearest.lat,
            lng: lines.nearest.lng,
            display_name: location?.display_name ?? lines.matched_names[0] ?? name,
            confidence: 'high',
            raw_query: name,
            bbox: lines.bbox,
          },
          lines: lines.lines,
        }
      }
      if (location) return { name, location }
      failed.push({ raw_text: name, reason: 'Feature not found' })
      return null
    })
  )

  const geocodeAvoidRoads = Promise.all(
    constraints.avoid_roads.map(async (name): Promise<GeocodedRoad | null> => {
      const lines = await findNamedLines(name, near)
      if (!lines) {
        failed.push({ raw_text: name, reason: 'Road not found' })
        return null
      }
      return {
        name,
        bbox: lines.bbox,
        sample_point: {
          lat: lines.nearest.lat,
          lng: lines.nearest.lng,
          display_name: lines.matched_names.join(', '),
          confidence: 'high',
          raw_query: name,
        },
        lines: lines.lines,
      }
    })
  )

  const endName = parsed.end_location?.trim()
  const geocodeEnd = endName
    ? // A park or an address first; a whole town only if nothing more exact is found.
      geocodeText(endName, routeProximity, ['poi', 'address'])
        .then((exact) => exact ?? geocodeText(endName, routeProximity, ['neighborhood', 'locality', 'place']))
        .then((found) => {
          if (!found) failed.push({ raw_text: endName, reason: 'Destination not found' })
          return found
        })
    : Promise.resolve(null)

  const [end, includePlaces, avoidPlaces, stayNear, avoidRoads] = await Promise.all([
    geocodeEnd,
    geocodePlaces(constraints.include_places, PLACE_TYPES),
    geocodePlaces(constraints.avoid_places),
    geocodeStayNear,
    geocodeAvoidRoads,
  ])

  return {
    parsed,
    start,
    end,
    geocoded_constraints: {
      include_places: includePlaces.filter((p): p is GeocodedPlace => p !== null),
      avoid_places: avoidPlaces.filter((p): p is GeocodedPlace => p !== null),
      avoid_roads: avoidRoads.filter((r): r is GeocodedRoad => r !== null),
      stay_near: stayNear.filter((p): p is GeocodedPlace => p !== null),
    },
    failed_geocodes: failed,
  }
}
