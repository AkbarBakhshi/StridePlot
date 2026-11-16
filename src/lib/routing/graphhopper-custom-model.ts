/**
 * Per-request GraphHopper custom model layered on top of the server's `run` profile
 * (graphhopper/custom_models/run.json). Statements only ever lower priority (multiply_by <= 1):
 * "prefer X" is expressed as "penalize everything that isn't X".
 */

export interface GraphHopperStatement {
  if?: string
  else_if?: string
  else?: string
  multiply_by: string
}

export interface GraphHopperCustomModel {
  priority: GraphHopperStatement[]
  distance_influence?: number
  areas?: {
    type: 'FeatureCollection'
    features: Array<{
      type: 'Feature'
      id: string
      properties: Record<string, never>
      geometry: GeoJSON.Polygon
    }>
  }
}

export interface RunCustomModelInput {
  surface_preferences?: { preferred?: string[]; prefer?: string[]; avoid?: string[] }
  elevation_preference?: string | null
  /** Places to avoid (neighborhoods, parks…) */
  avoid_place_areas?: GeoJSON.Polygon[]
  /** Corridors around roads the runner wants to avoid, grouped per road */
  avoid_road_corridors?: GeoJSON.Polygon[][]
  /** Corridors around features to stay near (trails, rivers) */
  stay_near_corridors?: GeoJSON.Polygon[]
  /** Extra areas to discourage, e.g. the outbound leg when routing the return leg */
  discourage_areas?: GeoJSON.Polygon[]
  /** Penalise traffic-light and road crossings (tempo runs, intervals). */
  minimize_stops?: boolean
  /** Areas to favour without requiring them, e.g. tree cover on a hot day */
  prefer_areas?: GeoJSON.Polygon[]
  /** Ground with streets mapped as lit, when the runner asked for lit streets */
  lit_areas?: GeoJSON.Polygon[]
  /** Where the runner has run before, when they want somewhere new */
  familiar_areas?: GeoJSON.Polygon[]
  /** Side trips off a road that rejoin it a little further on; all but closed, so the route stays on the road */
  blocked_areas?: GeoJSON.Polygon[]
  /**
   * Where a side trip left a main road: side streets here are all but closed, the main road
   * and footpaths are not. GraphHopper places a road in an area by its two end points, so a
   * driveway that leaves and rejoins the main road can only be closed by its road class.
   */
  side_streets_closed_areas?: GeoJSON.Polygon[]
}

const OFF_ROAD =
  'road_class == FOOTWAY || road_class == PATH || road_class == CYCLEWAY || road_class == PEDESTRIAN || road_class == TRACK || road_class == BRIDLEWAY || road_class == STEPS'
const UNPAVED =
  'surface == UNPAVED || surface == COMPACTED || surface == FINE_GRAVEL || surface == GRAVEL || surface == GROUND || surface == DIRT || surface == GRASS || surface == SAND || surface == WOOD'
const BUSY_ROAD = 'road_class == PRIMARY || road_class == SECONDARY'
const SIDEWALK = 'road_class == FOOTWAY && footway == SIDEWALK'
/** Paved multi-use paths: off-road, not a sidewalk or crossing, and not known to be unpaved. */
const PAVED_PATH = `(road_class == CYCLEWAY || road_class == PEDESTRIAN || (road_class == FOOTWAY && footway != SIDEWALK && footway != CROSSING)) && !(${UNPAVED})`
const SIDE_STREET =
  'road_class == RESIDENTIAL || road_class == SERVICE || road_class == UNCLASSIFIED || road_class == LIVING_STREET || road_class == ROAD'

/** Lower = more willing to detour onto nicer paths. GraphHopper's default is 70. */
const DISTANCE_INFLUENCE = 15

const PENALTY = {
  roadWhenPathsPreferred: '0.6',
  busyRoadWhenStreetsPreferred: '0.6',
  tertiaryWhenStreetsPreferred: '0.85',
  /** Collector roads, once they count as the "roads" a runner asked to avoid. */
  tertiaryWhenBusyAvoided: '0.55',
  pathWhenStreetsPreferred: '0.75',
  /** "Dirt trails": paved paths are second best, not as bad as roads. */
  pavedWhenTrailsPreferred: '0.7',
  notSidewalkWhenSidewalksPreferred: '0.75',
  sidewalkAvoided: '0.4',
  pavedPathAvoided: '0.4',
  busyRoadAvoided: '0.3',
  unpavedAvoided: '0.3',
  residentialAvoided: '0.7',
  steepWhenFlat: '0.5',
  flatWhenHilly: '0.75',
  avoidPlace: '0.2',
  avoidRoad: '0.25',
  outsideStayNear: '0.6',
  outsidePreferredArea: '0.75',
  /** Stronger than shade: lit streets are asked for as a safety matter. */
  outsideLitArea: '0.6',
  familiar: '0.6',
  discourage: '0.35',
  /** Has to outweigh every stacked penalty on the road the detour avoids. */
  pointlessDetour: '0.05',
  trafficSignal: '0.05',
  crossing: '0.3',
} as const

export function buildRunCustomModel(input: RunCustomModelInput): GraphHopperCustomModel {
  const priority: GraphHopperStatement[] = []
  const features: NonNullable<GraphHopperCustomModel['areas']>['features'] = []

  const preferred = input.surface_preferences?.preferred ?? input.surface_preferences?.prefer ?? []
  const avoid = input.surface_preferences?.avoid ?? []
  const anySurface = preferred.includes('any')

  if (!anySurface) {
    if (preferred.includes('trail') || preferred.includes('greenway')) {
      priority.push({
        if: `!(${OFF_ROAD}) && foot_network == MISSING`,
        multiply_by: PENALTY.roadWhenPathsPreferred,
      })
      // Asked for trails and not greenways: dirt and gravel over pavement.
      if (preferred.includes('trail') && !preferred.includes('greenway')) {
        priority.push({ if: PAVED_PATH, multiply_by: PENALTY.pavedWhenTrailsPreferred })
        priority.push({ if: SIDEWALK, multiply_by: PENALTY.pavedWhenTrailsPreferred })
      }
    } else if (preferred.includes('sidewalk') && !preferred.includes('residential') && !preferred.includes('residential_quiet')) {
      priority.push({
        if: 'road_class != FOOTWAY && road_class != PEDESTRIAN',
        multiply_by: PENALTY.notSidewalkWhenSidewalksPreferred,
      })
    } else if (preferred.includes('residential') || preferred.includes('residential_quiet')) {
      priority.push({ if: BUSY_ROAD, multiply_by: PENALTY.busyRoadWhenStreetsPreferred })
      priority.push({ if: 'road_class == TERTIARY', multiply_by: PENALTY.tertiaryWhenStreetsPreferred })
      // Unnamed footways are mostly sidewalks along arterials — not the quiet streets asked for.
      if (!preferred.includes('sidewalk')) {
        priority.push({
          if: `(${OFF_ROAD}) && foot_network == MISSING`,
          multiply_by: PENALTY.pathWhenStreetsPreferred,
        })
      }
    }
  }

  if (avoid.includes('primary_road')) {
    priority.push({ if: BUSY_ROAD, multiply_by: PENALTY.busyRoadAvoided })
    priority.push({ if: 'road_class == TERTIARY', multiply_by: PENALTY.tertiaryWhenBusyAvoided })
  }
  if (avoid.includes('trail')) {
    priority.push({ if: `(${OFF_ROAD}) && (${UNPAVED})`, multiply_by: PENALTY.unpavedAvoided })
    priority.push({ if: 'road_class == TRACK', multiply_by: PENALTY.unpavedAvoided })
  }
  if (avoid.includes('sidewalk')) priority.push({ if: SIDEWALK, multiply_by: PENALTY.sidewalkAvoided })
  if (avoid.includes('greenway')) priority.push({ if: PAVED_PATH, multiply_by: PENALTY.pavedPathAvoided })
  if (avoid.includes('residential')) {
    priority.push({ if: 'road_class == RESIDENTIAL', multiply_by: PENALTY.residentialAvoided })
  }

  if (input.minimize_stops) {
    // Crossing edges are short, so only a steep factor makes the router detour around them:
    // a 15 m signalised crossing at 0.05 costs like a 300 m detour.
    priority.push({ if: 'crossing == TRAFFIC_SIGNALS', multiply_by: PENALTY.trafficSignal })
    priority.push({
      if: 'crossing == MARKED || crossing == UNMARKED || crossing == UNCONTROLLED || crossing == RAILWAY || crossing == RAILWAY_BARRIER',
      multiply_by: PENALTY.crossing,
    })
  }

  if (input.elevation_preference === 'flat') {
    priority.push({ if: 'average_slope > 4 || average_slope < -4', multiply_by: PENALTY.steepWhenFlat })
  } else if (input.elevation_preference === 'hilly') {
    priority.push({ if: 'average_slope < 2 && average_slope > -2', multiply_by: PENALTY.flatWhenHilly })
  }

  const addAreaGroup = (prefix: string, polygons: GeoJSON.Polygon[]): string | null => {
    if (polygons.length === 0) return null
    const ids = polygons.map((geometry, i) => {
      const id = `${prefix}${i}`
      features.push({ type: 'Feature', id, properties: {}, geometry })
      return `in_${id}`
    })
    return ids.join(' || ')
  }

  const avoidPlaces = addAreaGroup('ap', input.avoid_place_areas ?? [])
  if (avoidPlaces) priority.push({ if: avoidPlaces, multiply_by: PENALTY.avoidPlace })

  for (const [roadIdx, corridor] of (input.avoid_road_corridors ?? []).entries()) {
    const condition = addAreaGroup(`ar${roadIdx}_`, corridor)
    if (condition) priority.push({ if: condition, multiply_by: PENALTY.avoidRoad })
  }

  const stayNear = addAreaGroup('sn', input.stay_near_corridors ?? [])
  if (stayNear) priority.push({ if: `!(${stayNear})`, multiply_by: PENALTY.outsideStayNear })

  const preferredAreas = addAreaGroup('pa', input.prefer_areas ?? [])
  if (preferredAreas) priority.push({ if: `!(${preferredAreas})`, multiply_by: PENALTY.outsidePreferredArea })

  const litAreas = addAreaGroup('la', input.lit_areas ?? [])
  if (litAreas) priority.push({ if: `!(${litAreas})`, multiply_by: PENALTY.outsideLitArea })

  const familiar = addAreaGroup('fa', input.familiar_areas ?? [])
  if (familiar) priority.push({ if: familiar, multiply_by: PENALTY.familiar })

  const discourage = addAreaGroup('dc', input.discourage_areas ?? [])
  if (discourage) priority.push({ if: discourage, multiply_by: PENALTY.discourage })

  const blocked = addAreaGroup('bd', input.blocked_areas ?? [])
  if (blocked) priority.push({ if: blocked, multiply_by: PENALTY.pointlessDetour })

  const sideStreetsClosed = addAreaGroup('ss', input.side_streets_closed_areas ?? [])
  if (sideStreetsClosed) {
    priority.push({ if: `(${sideStreetsClosed}) && (${SIDE_STREET})`, multiply_by: PENALTY.pointlessDetour })
  }

  return {
    priority,
    distance_influence: DISTANCE_INFLUENCE,
    ...(features.length > 0 ? { areas: { type: 'FeatureCollection', features } } : {}),
  }
}
