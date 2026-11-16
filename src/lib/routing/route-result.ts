import type { RoutePoi, SurfaceType } from '../types'

/** Engine-neutral routing result shared by the Valhalla and GraphHopper pipelines. */

export interface RouteSegment {
  /** Street or trail name */
  name: string
  /** Coordinates for this segment (subset of the full route) as [lat, lng] */
  coordinates: [number, number][]
  /** Distance of this segment in miles */
  distance: number
  /** Time for this segment in seconds */
  time_seconds: number
  /** Whether the surface is rough/unpaved */
  rough_surface: boolean
  /** The maneuver instruction ('' when the segment continues the previous maneuver) */
  instruction: string
  /** Surface classification from real OSM attributes; when absent it is guessed from the name. */
  surface_type?: SurfaceType
}

export interface RouteResult {
  /** Decoded coordinates as [lat, lng] pairs */
  coordinates: [number, number][]
  /** Total distance in miles */
  distance: number
  /** Estimated time in seconds */
  time_seconds: number
  /** Bounding box [min_lng, min_lat, max_lng, max_lat] */
  bbox: [number, number, number, number]
  segments: RouteSegment[]
  /** Crossings and amenities along the route, ordered by `mile`. */
  pois?: RoutePoi[]
  /** The raw engine response (for debugging) */
  raw_response?: unknown
}
