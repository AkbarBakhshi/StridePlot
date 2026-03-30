import { geocodeText, geocodeRoad } from './mapbox-geocoder'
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

export interface GeocodeParamsOptions {
  home_lat?: number
  home_lng?: number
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
      : DEFAULT_PROXIMITY

  // --- 1. Geocode start location ---
  let start: GeocodedLocation | null = null
  const { start_location } = parsed

  if (start_location.type === 'current') {
    if (options?.home_lat != null && options?.home_lng != null) {
      start = {
        lat: options.home_lat,
        lng: options.home_lng,
        display_name: 'Current location',
        confidence: 'high',
        raw_query: 'current',
      }
    } else {
      start = {
        lat: DEFAULT_PROXIMITY[1],
        lng: DEFAULT_PROXIMITY[0],
        display_name: 'Default location (Zionsville, IN)',
        confidence: 'low',
        raw_query: 'current',
      }
      failed.push({
        raw_text: 'current location',
        reason: 'No user location provided — using default',
      })
    }
  } else if (start_location.type === 'address' && start_location.address) {
    start = await geocodeText(start_location.address, proximity, ['address', 'poi', 'place'])
    if (!start) {
      failed.push({ raw_text: start_location.address, reason: 'Address not found' })
    }
  } else if (start_location.type === 'named_place' && start_location.place_name) {
    start = await geocodeText(start_location.place_name, proximity, ['poi', 'neighborhood', 'place'])
    if (!start) {
      failed.push({ raw_text: start_location.place_name, reason: 'Place not found' })
    }
  }

  const routeProximity: [number, number] = start
    ? [start.lng, start.lat]
    : proximity

  // --- 2. Geocode named constraints ---
  const { constraints } = parsed

  const includePlaces: GeocodedPlace[] = []
  for (const name of constraints.include_places) {
    const location = await geocodeText(name, routeProximity, ['poi', 'neighborhood', 'place'])
    if (location) {
      includePlaces.push({ name, location })
    } else {
      failed.push({ raw_text: name, reason: 'Place not found' })
    }
  }

  const stayNear: GeocodedPlace[] = []
  for (const name of constraints.stay_near) {
    const location = await geocodeText(name, routeProximity, ['poi', 'neighborhood', 'place'])
    if (location) {
      stayNear.push({ name, location })
    } else {
      failed.push({ raw_text: name, reason: 'Feature not found' })
    }
  }

  const avoidPlaces: GeocodedPlace[] = []
  for (const name of constraints.avoid_places) {
    const location = await geocodeText(name, routeProximity)
    if (location) {
      avoidPlaces.push({ name, location })
    } else {
      failed.push({ raw_text: name, reason: 'Place not found' })
    }
  }

  const avoidRoads: GeocodedRoad[] = []
  for (const name of constraints.avoid_roads) {
    const road = await geocodeRoad(name, routeProximity[1], routeProximity[0])
    if (road) {
      avoidRoads.push({ name, bbox: road.bbox, sample_point: road.sample_point })
    } else {
      failed.push({ raw_text: name, reason: 'Road not found' })
    }
  }

  return {
    parsed,
    start,
    geocoded_constraints: {
      include_places: includePlaces,
      avoid_places: avoidPlaces,
      avoid_roads: avoidRoads,
      stay_near: stayNear,
    },
    failed_geocodes: failed,
  }
}
