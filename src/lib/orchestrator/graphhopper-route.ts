import { bearing, haversineDistance, pointAtDistance } from './geo-utils'
import { buildRouteSeed, createSeededRandom } from './seeded-rng'
import { assembleRouteResponse } from './route-assembler'
import { assessRunnerNeeds, hasRunnerNeeds, readRunnerNeeds, type NeedsContext } from './runner-needs'
import {
  distanceError,
  distanceProblem,
  getOptionDistanceToleranceMiles,
  milesOutsideWindow,
  planDistance,
  spreadTargets,
  type DistancePlan,
} from '../distance-plan'
import { findAmenities, findLocalAmenities, type Amenity } from '../geocoding/amenities'
import {
  closestOnRoute,
  countStops,
  locateAmenities,
  nearbyStops,
  NEARBY_STOP_METERS,
  planAmenityLoop,
  stopZones,
  usableStops,
} from '../route-amenities'
import { loadShadeGrid, routeShadeShare, shadeAreas, type ShadeGrid } from '../shade'
import { describeLighting, litAreas, loadLitGrid, routeLighting, type LitGrid } from '../lighting'
import { compassPoint, getRunWeather, headwindBalance, type RunWeather } from '../weather'
import { gridRectangles } from '../grid-areas'
import { cellKey, familiarShare, FAMILIAR_CELL_LAT, FAMILIAR_CELL_LNG, type CellKey } from '../run-history'
import { analyzeOverlap, overlapCost, sharedRetracing, type OverlapAnalysis } from '../scoring/loop-quality'
import { detourMiles, findPointlessDetours, type Detour } from '../scoring/detours'
import { pickDistinct } from '../scoring/route-similarity'
import { scoreRoute } from '../scoring/score-route'
import { isShapeFailure, validateRoute } from '../scoring/validate-route'
import { classifyRoute } from '../scoring/surface-classifier'
import {
  GraphHopperError,
  requestPointToPoint,
  requestRoundTrip,
  type GraphHopperRoute,
} from '../routing/graphhopper-client'
import {
  buildRunCustomModel,
  type GraphHopperCustomModel,
  type RunCustomModelInput,
} from '../routing/graphhopper-custom-model'
import { circlePolygon, corridorPolygons } from '../routing/area-polygons'
import { cutRoute, splitRoute } from '../routing/cut-route'
import { milesAlongLines, milesOnSections } from '../scoring/avoided-sections'
import { coverageLabel } from '../coverage'
import { formatDuration, validPace } from '../pace'
import { formatDistance, formatPaceIn, unitOf, type DistanceUnit } from '../units'
import type { AvoidedSection, GenerateRouteRequest, GenerateRouteResponse, GeneratedRoute, RunnerNeeds, StopPlace, AddStopRequest, AddStopResponse } from '../types'

type RouteKind = 'loop' | 'out_and_back' | 'point_to_point'
type Constraints = NonNullable<GenerateRouteRequest['geocoded_constraints']>

const METERS_PER_MILE = 1609.344
const LOOP_CANDIDATES = 6
const LOOP_CANDIDATES_WITH_NEEDS = 10
/**
 * Later stages (planned stop circles, another wave of seeds, planned-corner loops) run only
 * while fewer than this many distinct options pass every check.
 */
const WANTED_OPTIONS = 3
/** Loops through planned corners, tried when round trips leave too few options (a thin network). */
const PLANNED_LOOP_CANDIDATES = 4
/** Engine requests allowed for one route request: a guard for a shared or hosted engine. */
const MAX_ENGINE_CALLS = 160
/** Past this many calls, pointless detours are left in rather than requested again. */
const DETOUR_REPAIR_CALL_LIMIT = 120
/** Optional stages are skipped once a request has taken this long. */
const STAGE_TIME_BUDGET_MS = 10_000
/** No engine request is started after this long. */
const HARD_TIME_BUDGET_MS = 20_000
/** Mid-run retracing up to this share is forgiven when most candidates retrace the same stretch. */
const MAX_FORGIVEN_RETRACE = 0.15
/** A candidate shares another's retracing when this much of it is on the same stretch. */
const SHARED_RETRACE_SHARE = 0.5
const OUT_AND_BACK_CANDIDATES = 3
const AMENITY_LOOP_CANDIDATES = 3
/** Closest stops of each requested type that get a loop of their own. */
const VIA_STOP_CANDIDATES = 2
/** A trail's own path is close to straight, so less is lost to wiggle than on streets. */
const TRAIL_CIRCUITY = 1.1
/** Side waypoints past the stop, as shares of the spare distance, to make up the length. */
const VIA_STOP_DETOUR_SHARES = [0.3, 0.45]
/** A route that reaches a requested stop may run this much longer (share of the target). */
const STOP_DISTANCE_ALLOWANCE = 0.2
/** How far the way home must stay from the way out, so the loop doesn't turn around. */
const VIA_RETURN_HALF_WIDTH_M = 80
/** A return that retraces more than this is an out-and-back, not a loop. */
const MAX_LOOP_RETRACE = 0.45
const DISTANCE_SCAN_SCALES = [0.75, 0.85, 0.95, 1.05, 1.2]
/** Long runs get water and restrooms on the map even when not asked for. */
const SHOW_AMENITIES_FROM_MILES = 8
/** Below this, wind direction isn't worth planning around. */
const WIND_AWARE_MPH = 10
/** Shade is favoured automatically from this "feels like" temperature. */
const HOT_FEELS_LIKE_F = 80
const MAX_DISTANCE_CORRECTIONS = 3
/** Sizes this close (as a share) to one already tried give the same route back. */
const FIT_SAME_SIZE = 0.03
const MAX_RETURNED_OPTIONS = 5
/** With this many options passing their own checks, failing alternatives aren't offered. */
const MIN_CLEAN_OPTIONS = 2
/** Times a route is re-requested with its pointless detours closed off. */
const MAX_DETOUR_REPAIRS = 2
const DETOUR_BLOCK_HALF_WIDTH_M = 15
const MAX_DETOUR_POLYGONS = 30
/** A side trip that rejoins the route this close to where it left is a spur: out and straight back. */
const SPUR_REJOIN_METERS = 15
/** A repaired route may come out this much longer and still be the better one. */
const REPAIR_SLACK_MILES = 0.05
/** Stop routes that run long are ranked in steps of this, shortest first. */
const OVERRUN_BUCKET_MILES = 0.25
/** Straight-line → on-foot distance ratio used to place out-and-back turnarounds. */
const CIRCUITY = 1.25

const AVOID_ROAD_HALF_WIDTH_M = 25
const STAY_NEAR_HALF_WIDTH_M = 250
const STAY_NEAR_FALLBACK_RADIUS_M = 800
const AVOID_PLACE_DEFAULT_RADIUS_M = 400
/** Less of the route than this near a "stay near" feature is worth telling the runner. */
const STAY_NEAR_MIN_SHARE = 0.25
/** A start snapped further than this from where the runner asked is worth telling them. */
const START_SNAP_NOTE_METERS = 150
const RETURN_LEG_DISCOURAGE_HALF_WIDTH_M = 30
/** Wide enough to cover the far sidewalk of the road already run, so the way home is another road. */
const SAME_ROAD_HALF_WIDTH_M = 50
/** A round trip that runs more of itself both ways than this is re-routed as a real loop. */
const MAX_ROUND_TRIP_RETRACE = 0.15
/** A round trip further than this share off its target is corrected before it is made a true loop. */
const TRUE_LOOP_NEAR_SHARE = 0.25
const MAX_CORRIDOR_POLYGONS = 60
const INCLUDE_PLACE_PASS_MILES = 0.15
/** Crossing a marked section, or starting on it, is fine; running along it isn't. */
const MARKED_SECTION_TOLERANCE_MILES = 0.1
/** Familiar ground is discouraged in ~200 m blocks, which steers whole runs elsewhere. */
const FAMILIAR_BLOCK_CELLS = 5

interface Candidate {
  route: GraphHopperRoute
  calls: number
}

/**
 * Makes the engine requests for one route request. Every route comes back with its
 * pointless detours taken out where the engine can do without them, and the calls are counted.
 */
interface Router {
  /** Engine requests made so far, across every scope. */
  readonly calls: number
  /** The call or time budget is spent; further requests are refused. */
  readonly exhausted: boolean
  /** How many of those were second tries with a detour closed off. */
  readonly retries: number
  /**
   * A router for one chain of requests (a candidate being fitted, the legs of one loop).
   * It starts with the detours this one has learned and remembers its own, so the same
   * side trip isn't rediscovered on every request. Chains run in parallel each get their
   * own, which keeps results independent of which request finishes first.
   */
  scope(): Router
  roundTrip(
    input: RunCustomModelInput,
    options: Omit<Parameters<typeof requestRoundTrip>[0], 'custom_model'>
  ): Promise<GraphHopperRoute>
  /** A route through `points` in order ([lat, lng]). */
  pointToPoint(input: RunCustomModelInput, points: [number, number][]): Promise<GraphHopperRoute>
}

/** Detours a scope has dealt with: closed off because that helped, or left because it didn't. */
interface KnownDetours {
  blocked: GeoJSON.Polygon[]
  side_streets_closed: GeoJSON.Polygon[]
  unfixable: Set<string>
}

/**
 * The engine's loop generator routes through turn-around points of its own choosing, and
 * sometimes runs down a road to one and straight back. Nothing asked for that point, so the
 * spur is cut out. Only the start is somewhere the route has to go.
 */
function withoutViaSpurs(route: GraphHopperRoute, start: [number, number]): GraphHopperRoute {
  const spurs = findPointlessDetours(route, [start]).filter((d) => d.rejoin_meters <= SPUR_REJOIN_METERS)
  // Last first, so the earlier indices still point at the same places.
  return spurs.reverse().reduce((trimmed, spur) => cutRoute(trimmed, spur.from_index, spur.to_index), route)
}

function detourKey(detour: Detour): string {
  const [lng, lat] = detour.full_line[Math.floor(detour.full_line.length / 2)]
  return `${lat.toFixed(4)},${lng.toFixed(4)}`
}

/** Refused because the request's call or time budget is spent. */
export class RoutingBudgetError extends Error {}

interface RouterBudget {
  calls: number
  retries: number
  /** Most engine requests allowed. */
  limit: number
  /** Epoch ms after which no request is started. */
  deadline: number
}

function createRouter(
  counter: RouterBudget = { calls: 0, retries: 0, limit: MAX_ENGINE_CALLS, deadline: Infinity },
  known: KnownDetours = { blocked: [], side_streets_closed: [], unfixable: new Set() }
): Router {
  const exhausted = () => counter.calls >= counter.limit || Date.now() > counter.deadline
  const spend = () => {
    if (exhausted()) throw new RoutingBudgetError('routing budget spent')
    counter.calls++
  }

  const withKnown = (input: RunCustomModelInput, extra?: Pick<KnownDetours, 'blocked' | 'side_streets_closed'>) =>
    buildRunCustomModel({
      ...input,
      blocked_areas: [...(input.blocked_areas ?? []), ...known.blocked, ...(extra?.blocked ?? [])].slice(
        0,
        MAX_DETOUR_POLYGONS
      ),
      side_streets_closed_areas: [...known.side_streets_closed, ...(extra?.side_streets_closed ?? [])].slice(
        0,
        MAX_DETOUR_POLYGONS
      ),
    })

  /**
   * Low priority on a busy road makes the engine leave it for a side street and come back
   * a block later. Close those side trips and ask again; keep the retry only if it helped.
   */
  const withoutDetours = async (
    input: RunCustomModelInput,
    request: (model: GraphHopperCustomModel) => Promise<GraphHopperRoute>,
    via: [number, number][] = []
  ): Promise<GraphHopperRoute> => {
    const fixable = (route: GraphHopperRoute) =>
      findPointlessDetours(route, [...via, ...route.waypoints]).filter((d) => !known.unfixable.has(detourKey(d)))

    spend()
    let best = await request(withKnown(input))
    let detours = fixable(best)
    for (let pass = 0; pass < MAX_DETOUR_REPAIRS && detours.length > 0; pass++) {
      if (counter.calls >= DETOUR_REPAIR_CALL_LIMIT || exhausted()) break
      const closing: Pick<KnownDetours, 'blocked' | 'side_streets_closed'> = { blocked: [], side_streets_closed: [] }
      for (const detour of detours) {
        if (detour.off_main_road) {
          closing.side_streets_closed.push(...corridorPolygons([detour.full_line], DETOUR_BLOCK_HALF_WIDTH_M, 6))
          continue
        }
        const corridor = corridorPolygons([detour.line], DETOUR_BLOCK_HALF_WIDTH_M, 6)
        const [lng, lat] = detour.line[Math.floor(detour.line.length / 2)]
        closing.blocked.push(...(corridor.length > 0 ? corridor : [circlePolygon(lat, lng, DETOUR_BLOCK_HALF_WIDTH_M, 8)]))
      }
      spend()
      counter.retries++
      const retry = await request(withKnown(input, closing)).catch(() => null)
      const retryDetours = retry ? fixable(retry) : []
      if (
        !retry ||
        detourMiles(retryDetours) >= detourMiles(detours) ||
        retry.distance > best.distance + REPAIR_SLACK_MILES
      ) {
        // Closing these didn't help (a via point sits there, or there is no other way through).
        for (const detour of detours) known.unfixable.add(detourKey(detour))
        break
      }
      known.blocked.push(...closing.blocked)
      known.side_streets_closed.push(...closing.side_streets_closed)
      best = retry
      detours = retryDetours
    }
    return best
  }

  return {
    get calls() {
      return counter.calls
    },
    get retries() {
      return counter.retries
    },
    get exhausted() {
      return exhausted()
    },
    scope: () =>
      createRouter(counter, {
        blocked: [...known.blocked],
        side_streets_closed: [...known.side_streets_closed],
        unfixable: new Set(known.unfixable),
      }),
    roundTrip: async (input, options) =>
      withoutViaSpurs(
        await withoutDetours(input, (custom_model) => requestRoundTrip({ ...options, custom_model })),
        options.start
      ),
    pointToPoint: (input, points) =>
      withoutDetours(input, (custom_model) => requestPointToPoint({ points, custom_model }), points),
  }
}

interface EvaluatedCandidate {
  generated: GeneratedRoute
  /** [lat, lng] path, for telling near-identical options apart. */
  coordinates: [number, number][]
  /** Fails on where it goes (avoided roads, highways, surfaces, very low score). */
  hard_failure: boolean
  /** Fails only on retracing itself too much. */
  shape_failure: boolean
  /** Where a loop runs itself both ways; null for other kinds of route. */
  overlap: OverlapAnalysis | null
  units: DistanceUnit
  passes_include_places: boolean
  /** Passes every water/restroom stop the runner asked for (true when none were asked for). */
  meets_requested_stops: boolean
  within_tolerance: boolean
  /** Off the target for a single distance; outside the window for a range. */
  distance_error_miles: number
  /** Miles outside the lengths the runner would accept; 0 inside. */
  outside_window_miles: number
  backtrack_ratio: number
  needs_penalty: number
  /** 0 = headwind out and tailwind home, 1 = the reverse; 0 when calm. */
  wind_penalty: number
  overall_score: number
}

/** Everything a request needs before routing: its plan, lookups, custom model, router and how routes are judged. */
async function prepareRouting(request: GenerateRouteRequest, startedAt = Date.now()) {
  const { parsed, start, geocoded_constraints: geo } = request
  const pace = validPace(request.pace_minutes_per_mile)
  const units = unitOf(request.units)
  const fmt = (miles: number) => formatDistance(miles, units)

  const distance = parsed.distance as Record<string, unknown> | undefined
  const plan = planDistance(distance, units)
  const problem = distanceProblem(plan, units)
  if (problem) return { problem }
  const targetMiles = plan.targetMiles
  const toleranceMiles = (targetMiles * ((distance?.tolerance_pct as number) ?? 10)) / 100
  const constraints = parsed.constraints as Record<string, unknown> | undefined
  const surfacePrefs = (parsed.surface_preferences ??
    parsed.surfacePreferences) as RunCustomModelInput['surface_preferences']
  const elevationPref = (parsed.elevation_preference ?? null) as string | null
  const lightingRequired = (parsed.lighting_required ?? parsed.lightingRequired) as
    | boolean
    | undefined

  const includePlaces = geo?.include_places ?? []
  const kind: RouteKind =
    constraints?.out_and_back === true || parsed.route_type === 'out_and_back'
      ? 'out_and_back'
      : (constraints?.point_to_point === true && includePlaces.length > 0) || request.end
        ? 'point_to_point'
        : 'loop'

  const needs = readRunnerNeeds(parsed)
  const wantsAmenities = needs.water || needs.restroom
  const reachMeters = Math.max(1, targetMiles * 0.45) * METERS_PER_MILE
  const [amenityLookup, areaAmenities, weather, shadeGrid, litGrid] = await Promise.all([
    wantsAmenities || targetMiles >= SHOW_AMENITIES_FROM_MILES ? findAmenities(start, reachMeters) : null,
    // Every stop in reach, to offer as one the runner can add; only from the local index.
    findLocalAmenities(start, reachMeters + NEARBY_STOP_METERS),
    getRunWeather(start, (parsed.time_of_day ?? null) as string | null, {
      day_offset: parsed.run_day_offset as number | null | undefined,
      hour: parsed.run_hour as number | null | undefined,
    }),
    loadShadeGrid(),
    loadLitGrid(),
  ])
  const nearbyAmenities = amenityLookup?.amenities ?? []
  const windFrom = weather && weather.wind_mph >= WIND_AWARE_MPH && kind !== 'point_to_point' ? weather.wind_from_deg : null
  const hot = weather != null && weather.feels_like_f >= HOT_FEELS_LIKE_F
  const shade = needs.prefer_shade || hot ? shadeGrid : null
  const familiar = request.familiar_cells?.length
    ? new Set(request.familiar_cells.map(([row, col]) => cellKey(row, col)))
    : null
  const needsContext: NeedsContext = {
    needs,
    amenities: amenityLookup?.available
      ? {
          water: nearbyAmenities.filter((a) => a.type === 'water').length,
          restroom: nearbyAmenities.filter((a) => a.type === 'restroom').length,
        }
      : null,
    shade: needs.prefer_shade || hot ? { available: shadeGrid != null, weight: needs.prefer_shade ? 2 : 1 } : null,
    has_run_history: familiar != null,
    lighting: needs.prefer_lit ? { available: litGrid != null } : null,
    units,
  }
  // Lighting is measured when it was asked for or the run is in the dark; it steers the route only when asked.
  const lighting = litGrid && (needs.prefer_lit || weather?.dark) ? litGrid : null
  const modelInput: RunCustomModelInput = {
    ...buildModelInput(start, geo, surfacePrefs, elevationPref, request.avoid_lines ?? []),
    minimize_stops: needs.minimize_stops,
    prefer_areas: shade ? shadeAreas(shade, start, reachMeters, MAX_CORRIDOR_POLYGONS) : undefined,
    lit_areas: litGrid && needs.prefer_lit ? litAreas(litGrid, start, reachMeters, MAX_CORRIDOR_POLYGONS) : undefined,
    familiar_areas:
      familiar && needs.prefer_new
        ? gridRectangles({
            cellLat: FAMILIAR_CELL_LAT,
            cellLng: FAMILIAR_CELL_LNG,
            cellWeight: (row, col) => (familiar.has(cellKey(row, col)) ? 1 : 0),
            center: start,
            radiusMeters: reachMeters,
            blockCells: FAMILIAR_BLOCK_CELLS,
            threshold: 0.2,
            maxPolygons: MAX_CORRIDOR_POLYGONS,
          })
        : undefined,
  }
  const gh = createRouter({
    calls: 0,
    retries: 0,
    limit: MAX_ENGINE_CALLS,
    deadline: startedAt + HARD_TIME_BUDGET_MS,
  })
  const evalContext: EvaluationContext = {
    kind,
    start,
    plan,
    toleranceMiles,
    pace,
    surfacePrefs,
    elevationPref,
    lightingRequired,
    geo,
    avoidRoadNames: [
      ...new Set([
        ...((constraints?.avoid_roads as string[] | undefined) ?? []),
        ...(geo?.avoid_roads ?? []).map((r) => r.name),
      ]),
    ],
    needsContext,
    amenities: nearbyAmenities,
    areaAmenities: areaAmenities ?? [],
    avoidedSections: request.avoid_lines ?? [],
    weather,
    windFrom,
    shadeGrid: shade,
    autoShade: hot && !needs.prefer_shade,
    familiar,
    litGrid: lighting,
    units,
  }
  return { startedAt, parsed, start, geo, pace, units, fmt, plan, targetMiles, toleranceMiles, constraints, surfacePrefs, elevationPref, lightingRequired, includePlaces, kind, needs, nearbyAmenities, windFrom, needsContext, modelInput, gh, evalContext }
}

/**
 * Generate running routes with GraphHopper.
 *
 * Loops use GraphHopper's round_trip algorithm with several seeds in parallel; each is
 * re-requested with a corrected distance until it lands within tolerance. Runner
 * preferences, avoided roads/places and stay-near corridors are expressed as a
 * per-request custom model, so the engine itself steers onto paths instead of the
 * route being repaired afterwards.
 */
export async function generateWithGraphHopper(
  request: GenerateRouteRequest
): Promise<GenerateRouteResponse> {
  const startedAt = Date.now()
  const setup = await prepareRouting(request, startedAt)
  if ('problem' in setup) {
    return { success: false, route: null, iterations: 0, error: setup.problem, debug: { engine: 'graphhopper', elapsed_ms: 0 } }
  }
  const { parsed, start, geo, fmt, plan, targetMiles, toleranceMiles, includePlaces, kind, needs, nearbyAmenities, windFrom, needsContext, modelInput, gh, evalContext } = setup
  // Several stops of a kind are only met by loops planned through them; round trips rarely pass even one.
  const severalStops = (needs.restroom_stops ?? 1) > 1 || (needs.water_stops ?? 1) > 1
  // Needs are met by choosing among candidates, so give the ranking more to choose from.
  const loopCandidates = hasRunnerNeeds(needs) && !severalStops ? LOOP_CANDIDATES_WITH_NEEDS : LOOP_CANDIDATES
  const random = createSeededRandom(
    buildRouteSeed(
      { parsed, start, geocoded_constraints: geo, variation: request.variation },
      kind
    )
  )
  const attract = includePlaces[0]?.location ?? geo?.stay_near?.[0]?.location
  const attractBearing = attract ? bearing(start.lat, start.lng, attract.lat, attract.lng) : undefined
  const startPoint: [number, number] = [start.lat, start.lng]
  const optionWindow = getOptionDistanceToleranceMiles(targetMiles)
  // Only routes inside the option window are shown, so fit to that rather than the looser tolerance.
  const fitTolerance = Math.min(toleranceMiles, optionWindow)
  // A range gets candidates of different lengths across it, not several at its midpoint.
  const roundTrips = (count: number, firstIndex = 0) => {
    const targets = spreadTargets(plan, count, fitTolerance)
    const seen = new Set<string>()
    return Array.from({ length: count }, (_, n) => {
      const i = firstIndex + n
      const seed = Math.floor(random() * 2_000_000_000)
      const jitter = (random() - 0.5) * 40
      const aim = i % 2 === 0 ? attractBearing : (windFrom ?? undefined)
      const heading = aim != null ? (aim + jitter + 360) % 360 : undefined
      const chain = gh.scope()
      return fitDistance(
        targets[n],
        fitTolerance,
        async (meters) => {
          const loop = await chain.roundTrip(modelInput, { start: startPoint, distance_meters: meters, seed, heading })
          // Re-routing as a true loop costs two more requests; only worth it near the length wanted.
          return Math.abs(loop.distance - targets[n]) <= targets[n] * TRUE_LOOP_NEAR_SHARE
            ? asTrueLoop(loop, startPoint, chain, modelInput)
            : loop
        },
        seen
      )
    })
  }
  // Round trips follow the engine's own idea of a loop; on a thin network they keep finding
  // the same one. These go out to planned corners (a triangle or a square) and home another way.
  const plannedLoops = (count: number) => {
    const targets = spreadTargets(plan, count, fitTolerance)
    const firstRotation = random() * 360
    return Array.from({ length: count }, (_, n) => {
      const rotation = (firstRotation + (360 * n) / count) % 360
      const sides = n % 2 === 0 ? 3 : 4
      const chain = gh.scope()
      return fitDistance(targets[n], fitTolerance, async (meters) => {
        const corners = polygonCorners(startPoint, meters / METERS_PER_MILE / CIRCUITY, sides, rotation)
        const loop = await routeLegsWithoutReuse([startPoint, ...corners, startPoint], chain, modelInput)
        // Nothing asked for the corners, so a spur out to one and back is cut.
        return withoutViaSpurs(loop, startPoint)
      })
    })
  }

  let tasks: Promise<Candidate | Candidate[]>[]
  let viaStops: Promise<ViaStopLoops<Amenity>>[] = []
  /** Planned circles through stops; started only when the loops via each stop fall short. */
  let amenityCircles: (() => Promise<Candidate[]>[]) | null = null
  if (kind === 'out_and_back') {
    // Head into the wind while fresh so it's at your back on the way home.
    const aim = attractBearing ?? windFrom ?? undefined
    const firstHeading = aim ?? random() * 360
    const targets = spreadTargets(plan, OUT_AND_BACK_CANDIDATES, fitTolerance)
    // "Out and back on the Monon": turn around on the trail itself, each way along it.
    const trail = geo?.stay_near?.find((place) => place.lines && place.lines.length > 0)?.lines
    const directions = trail ? trailTurnarounds(trail, startPoint, targetMiles / 2 / TRAIL_CIRCUITY).length : 0
    const alongTrail = Array.from({ length: directions }, (_, direction) => {
      const chain = gh.scope()
      return fitDistance(targetMiles, fitTolerance, (meters) => {
        const turnarounds = trailTurnarounds(trail!, startPoint, meters / METERS_PER_MILE / 2 / TRAIL_CIRCUITY)
        const turn = turnarounds[direction] ?? turnarounds[0]
        return chain.pointToPoint(modelInput, [startPoint, turn, startPoint])
      })
    })
    tasks = Array.from({ length: Math.max(1, OUT_AND_BACK_CANDIDATES - alongTrail.length) }, (_, i) => {
      const heading = (firstHeading + (aim != null ? (i - 1) * 25 : i * 120) + 360) % 360
      const chain = gh.scope()
      return fitDistance(targets[i], fitTolerance, (meters) => {
        const [lat, lng] = pointAtDistance(start.lat, start.lng, heading, meters / 2 / CIRCUITY / METERS_PER_MILE)
        return chain.pointToPoint(modelInput, [startPoint, [lat, lng], startPoint])
      })
    })
    tasks.push(...alongTrail)
  } else if (kind === 'point_to_point') {
    tasks = [
      gh
        .pointToPoint(modelInput, [
          startPoint,
          ...includePlaces.map((p) => [p.location.lat, p.location.lng] as [number, number]),
          ...(request.end ? [[request.end.lat, request.end.lng] as [number, number]] : []),
        ])
        .then((route) => ({ route, calls: 1 })),
    ]
  } else {
    tasks = roundTrips(loopCandidates)
    const reachable = includePlaces.every(
      (p) => haversineDistance(start.lat, start.lng, p.location.lat, p.location.lng) <= targetMiles * 0.45
    )
    if (includePlaces.length > 0 && reachable) {
      tasks.push(loopThroughPlaces(startPoint, includePlaces, gh.scope(), modelInput))
      // Straight there and back another way is rarely the distance asked for; these go on
      // past the place, or step off the way home, to make up the miles.
      if (includePlaces.length === 1) {
        tasks.push(
          loopsViaStop(startPoint, includePlaces[0].location, targetMiles, fitTolerance, gh.scope(), modelInput).then(
            (loops) => loops.candidates
          )
        )
      }
    }
    // A stop this close to the start is in the first or last stretch whichever way a loop
    // goes, where it doesn't count (route-amenities `stopZones`), so loops aren't planned through it.
    const atStart = (a: Amenity) => {
      const zones = stopZones(targetMiles, { early: a.type === 'restroom' && !!needs.restroom_within_miles })
      return haversineDistance(start.lat, start.lng, a.lat, a.lng) * CIRCUITY < Math.min(zones.start, zones.finish)
    }
    const wantedAmenities = nearbyAmenities.filter(
      (a) => (a.type === 'water' ? needs.water : needs.restroom) && !atStart(a)
    )
    if (wantedAmenities.length > 0 && includePlaces.length === 0) {
      // Round trips only pass fountains by chance; these loops are built around them.
      const waterStops = needs.max_miles_between_water
        ? Math.ceil(targetMiles / needs.max_miles_between_water) - 1
        : 0
      const firstRotation = random() * 360
      amenityCircles = () =>
        Array.from({ length: AMENITY_LOOP_CANDIDATES }, (_, i) =>
          scanDistance(targetMiles, fitTolerance, (miles) =>
            routeLegsWithoutReuse(
              planAmenityLoop({
                start,
                amenities: wantedAmenities,
                loopMiles: miles / CIRCUITY,
                rotationDeg: firstRotation + (360 * i) / AMENITY_LOOP_CANDIDATES,
                waterStops,
                needWater: needs.water,
                needRestroom: needs.restroom,
                restroomCount: needs.restroom_stops ?? 1,
                waterCount: needs.water_stops ?? 1,
              }),
              gh.scope(),
              modelInput
            )
          )
        )
      // Planned circles ignore the path network, so a stop that's far by path makes them
      // far too long; these follow the real paths and reach the stop as early as they can.
      viaStops = (['water', 'restroom'] as const).flatMap((type) =>
        wantedAmenities
          .filter((a) => a.type === type)
          .map((a) => ({ amenity: a, miles: haversineDistance(start.lat, start.lng, a.lat, a.lng) }))
          .sort((a, b) => a.miles - b.miles)
          .slice(0, severalStops ? 1 : VIA_STOP_CANDIDATES)
          .map(({ amenity }) => loopsViaStop(startPoint, amenity, targetMiles, fitTolerance, gh.scope(), modelInput))
      )
      // "Two restroom stops": run to one, on to the next, and home another way.
      for (const type of ['water', 'restroom'] as const) {
        const count = type === 'water' ? needs.water_stops : needs.restroom_stops
        if (!count || count < 2) continue
        for (const chain of stopChains(start, wantedAmenities.filter((a) => a.type === type), count, targetMiles)) {
          viaStops.push(
            loopsViaStop(startPoint, chain[chain.length - 1], targetMiles, fitTolerance, gh.scope(), modelInput, chain.slice(0, -1))
          )
        }
      }
    }
  }

  const [settled, settledViaStops] = await Promise.all([Promise.allSettled(tasks), Promise.allSettled(viaStops)])
  const viaStopResults = settledViaStops.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const firstError = settled.find((r): r is PromiseRejectedResult => r.status === 'rejected')?.reason
  const candidates = dedupe([
    ...settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value].flat() : [])),
    ...viaStopResults.flatMap((r) => r.candidates),
  ])
  const restroomPaths = viaStopResults
    .filter((r) => r.stop.type === 'restroom' && !r.chained)
    .map((r) => r.outbound_miles)
  needsContext.closest_restroom_miles = restroomPaths.length > 0 ? Math.min(...restroomPaths) : null

  const evaluated = candidates.map((candidate) => evaluate(candidate, evalContext))
  /** Adds a stage's routes, evaluated, to the pool. */
  const addStage = async (stage: Promise<Candidate | Candidate[]>[]) => {
    const results = await Promise.allSettled(stage)
    const fresh = dedupe([...candidates, ...results.flatMap((r) => (r.status === 'fulfilled' ? [r.value].flat() : []))]).slice(
      candidates.length
    )
    candidates.push(...fresh)
    evaluated.push(...fresh.map((candidate) => evaluate(candidate, evalContext)))
  }
  const affordable = () => !gh.exhausted && Date.now() - startedAt < STAGE_TIME_BUDGET_MS
  const stopsRequested = needs.water || needs.restroom
  if (kind === 'loop') {
    // Each stage runs only while too few distinct routes pass every check, so a request
    // with enough good options stops early.
    if (amenityCircles && affordable() && distinctPassing(evaluated, true) < WANTED_OPTIONS) {
      await addStage(amenityCircles())
    }
    if (includePlaces.length === 0 && affordable() && distinctPassing(evaluated, false) < WANTED_OPTIONS) {
      await addStage(plannedLoops(PLANNED_LOOP_CANDIDATES))
    }
    // Round-trip lengths jump between seeds; another wave sometimes finds a few that fit.
    if (affordable() && distinctPassing(evaluated, false) < WANTED_OPTIONS) {
      await addStage(roundTrips(LOOP_CANDIDATES, loopCandidates))
    }
    forgiveSharedRetracing(evaluated)
  }

  if (candidates.length === 0) {
    console.error('[graphhopper] all candidates failed', firstError)
    return {
      success: false,
      route: null,
      iterations: gh.calls,
      error: friendlyError(firstError),
      debug: { engine: 'graphhopper', elapsed_ms: Date.now() - startedAt },
    }
  }

  // A stop the runner asked for is worth running a little long for.
  const failing = (c: EvaluatedCandidate) => c.hard_failure || c.shape_failure
  let ranked = evaluated
    .filter((c) => kind === 'point_to_point' || c.outside_window_miles === 0)
    .sort(compareCandidates)

  // The distance asked for comes first. A stop that can only be reached by running long is
  // offered as an alternative, never as the pick.
  const stopAllowance = Math.max(0, targetMiles * STOP_DISTANCE_ALLOWANCE - optionWindow)
  const longStopRoutes =
    stopsRequested && kind !== 'point_to_point'
      ? evaluated
          .filter(
            (c) =>
              c.meets_requested_stops &&
              !failing(c) &&
              c.outside_window_miles > 0 &&
              c.outside_window_miles <= stopAllowance
          )
          .sort(compareCandidates)
      : []

  if (ranked.length === 0) {
    // Nothing close enough: show the nearest few rather than nothing, and say so.
    ranked = [...evaluated].sort((a, b) => a.distance_error_miles - b.distance_error_miles).slice(0, 3)
    for (const c of ranked) {
      c.generated.score?.warnings.unshift(
        `closest route found is ${fmt(c.generated.distance_miles)} (you asked for ${plan.label})`
      )
    }
  }

  // Offer routes that pass their own checks when there are enough of them; the pick stays
  // either way, since ranking may have put a requested stop ahead of a tidy loop.
  const clean = ranked.filter((c) => !failing(c))
  const pool = clean.length >= MIN_CLEAN_OPTIONS ? ranked.filter((c, i) => i === 0 || !failing(c)) : ranked
  const options = pickDistinct(pool, (c) => c.coordinates, MAX_RETURNED_OPTIONS)

  const notes: string[] = []
  if (kind === 'loop') {
    for (const place of includePlaces) {
      const miles = haversineDistance(start.lat, start.lng, place.location.lat, place.location.lng)
      if (miles > targetMiles * 0.45) {
        notes.push(
          `${place.name} is ${fmt(miles)} away in a straight line — too far to take in on a ${plan.label} loop.`
        )
      }
    }
  }
  if (plan.assumed && kind !== 'point_to_point') {
    notes.push(`You didn't say how far, so I planned about ${plan.label}.`)
  }
  if (failing(options[0])) {
    notes.push("I couldn't find a route that meets everything you asked for — this is the closest.")
  }

  const stopAlternative = options[0].meets_requested_stops ? undefined : longStopRoutes[0]
  if (stopAlternative && !options.includes(stopAlternative)) {
    const miles = stopAlternative.generated.distance_miles
    stopAlternative.generated.score?.warnings.push(
      `${fmt(miles)} — ${miles > plan.maxMiles ? 'longer' : 'shorter'} than you asked for (${plan.label}), to take in the stop you wanted`
    )
    options.splice(1, 0, stopAlternative)
    options.length = Math.min(options.length, MAX_RETURNED_OPTIONS)
    notes.push(
      `Option 1 keeps to ${plan.label}, which isn't far enough to ${stopsWanted(needs)}. Option 2 does, at ${fmt(miles)}.`
    )
  }

  const [selected, ...alternatives] = options
  if (kind === 'point_to_point' && !plan.assumed && selected.outside_window_miles > 0) {
    notes.push(`Running there is ${fmt(selected.generated.distance_miles)}; you asked for ${plan.label}.`)
  }
  const [firstLat, firstLng] = selected.coordinates[0] ?? [start.lat, start.lng]
  const snapMeters = haversineDistance(start.lat, start.lng, firstLat, firstLng) * METERS_PER_MILE
  if (snapMeters > START_SNAP_NOTE_METERS) {
    const far = snapMeters >= 800 ? fmt(snapMeters / METERS_PER_MILE) : `${Math.round(snapMeters / 10) * 10} m`
    notes.push(`The nearest runnable path is ${far} from the start you gave, so the route begins there.`)
  }
  return {
    success: true,
    route: selected.generated,
    alternatives: alternatives.map((c) => c.generated),
    notes: notes.length > 0 ? notes : undefined,
    iterations: gh.calls,
    debug: { engine: 'graphhopper', elapsed_ms: Date.now() - startedAt, detour_retries: gh.retries },
  }
}

/** Where the side trip to an added stop may leave and rejoin the route, in metres from its closest point. */
const SIDE_TRIP_OFFSETS_M = [0, 150, 300]

/**
 * The engine route behind a route the runner already has: its segments, elevation and
 * crossings. Water and restrooms are left out; evaluation finds them again.
 */
export function routeFromGenerated(route: GeneratedRoute): GraphHopperRoute {
  const segments = route.geojson.features.flatMap((feature) => {
    if (feature.geometry.type !== 'LineString') return []
    const props = feature.properties ?? {}
    return [
      {
        name: String(props.name ?? ''),
        coordinates: feature.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number]),
        distance: Number(props.distance ?? 0),
        time_seconds: Number(props.time_seconds ?? 0),
        rough_surface: Boolean(props.rough_surface),
        instruction: String(props.instruction ?? ''),
        ...(props.surface_type ? { surface_type: props.surface_type } : {}),
      },
    ]
  })
  const coordinates: [number, number][] = []
  for (const segment of segments) {
    for (const coord of segment.coordinates) {
      const previous = coordinates[coordinates.length - 1]
      if (!previous || previous[0] !== coord[0] || previous[1] !== coord[1]) coordinates.push(coord)
    }
  }
  return {
    coordinates,
    distance: segments.reduce((sum, s) => sum + s.distance, 0),
    time_seconds: segments.reduce((sum, s) => sum + s.time_seconds, 0),
    bbox: route.bbox,
    segments,
    pois: (route.pois ?? []).filter((poi) => poi.type !== 'water' && poi.type !== 'restroom'),
    elevation: route.elevation_profile ?? {
      points: [],
      total_gain_ft: route.elevation_gain_ft,
      total_loss_ft: route.elevation_loss_ft,
      max_elevation_ft: 0,
      min_elevation_ft: 0,
    },
    waypoints: route.waypoints_used,
  }
}

/**
 * The route the runner has, with a side trip to a stop they picked on the map: it leaves
 * the route near the stop, goes to it, and rejoins, keeping the rest as it was. The way in
 * and out is the shortest of a few nearby leaving and rejoining points.
 */
export async function addStopToRoute({ request, route, stop }: AddStopRequest): Promise<AddStopResponse> {
  const setup = await prepareRouting(request)
  if ('problem' in setup) return { success: false, error: setup.problem }
  const { gh, modelInput, evalContext, plan, fmt } = setup
  const base = routeFromGenerated(route)
  const coords = base.coordinates
  if (coords.length < 2) return { success: false, error: 'That route has no path to add a stop to.' }

  const along = [0]
  for (let i = 1; i < coords.length; i++) {
    along.push(along[i - 1] + haversineDistance(coords[i - 1][0], coords[i - 1][1], coords[i][0], coords[i][1]) * METERS_PER_MILE)
  }
  const milesPerMeter = along[along.length - 1] > 0 ? base.distance / along[along.length - 1] : 0
  const { index } = closestOnRoute(coords, base.distance, stop)
  const before = (meters: number) => {
    let i = index
    while (i > 0 && along[i] > meters) i--
    return i
  }
  const after = (meters: number) => {
    let i = index
    while (i < coords.length - 1 && along[i] < meters) i++
    return i
  }
  const entries = [...new Set(SIDE_TRIP_OFFSETS_M.map((d) => before(along[index] - d)))]
  const exits = [...new Set(SIDE_TRIP_OFFSETS_M.map((d) => after(along[index] + d)))]
  const stopPoint: [number, number] = [stop.lat, stop.lng]
  const [legsIn, legsOut] = await Promise.all([
    Promise.allSettled(entries.map((i) => gh.pointToPoint(modelInput, [coords[i], stopPoint]))),
    Promise.allSettled(exits.map((j) => gh.pointToPoint(modelInput, [stopPoint, coords[j]]))),
  ])
  let best: { i: number; j: number; legIn: GraphHopperRoute; legOut: GraphHopperRoute; added: number } | null = null
  entries.forEach((i, a) => {
    const legIn = legsIn[a]
    if (legIn.status !== 'fulfilled') return
    exits.forEach((j, b) => {
      const legOut = legsOut[b]
      if (legOut.status !== 'fulfilled' || j < i) return
      const added = legIn.value.distance + legOut.value.distance - (along[j] - along[i]) * milesPerMeter
      if (!best || added < best.added) best = { i, j, legIn: legIn.value, legOut: legOut.value, added }
    })
  })
  if (!best) return { success: false, error: "I couldn't find a way to that stop from the route." }
  const { i, j, legIn, legOut } = best as NonNullable<typeof best>

  const [head] = splitRoute(base, i)
  const [, tail] = splitRoute(base, j)
  const spliced = concatRoutes(concatRoutes(concatRoutes(head, legIn), legOut), tail)
  const evaluated = evaluate(
    { route: spliced, calls: gh.calls },
    { ...evalContext, addedStops: [...(route.added_stops ?? []), stop] }
  )
  const generated = evaluated.generated
  const addedMiles = generated.distance_miles - route.distance_miles
  const outside = milesOutsideWindow(plan, generated.distance_miles)
  let distanceNote: string | undefined
  if (outside > 0 && !plan.assumed) {
    const longer = generated.distance_miles > plan.maxMiles
    distanceNote = `${fmt(generated.distance_miles)}, ${fmt(outside)} ${longer ? 'more' : 'less'} than the ${plan.label} you asked for`
    generated.score?.warnings.unshift(`${distanceNote}, with the stops you added`)
  }
  return {
    success: true,
    route: generated,
    added_miles: Math.round(addedMiles * 100) / 100,
    ...(distanceNote ? { distance_note: distanceNote } : {}),
  }
}

/**
 * Re-request with a corrected distance until the routed length is within tolerance.
 *
 * Once tries have landed both short and long, the next size is read off the line between
 * the closest of each, not scaled from the last try alone: on a thin network the length
 * jumps between a few loops (2.5 mi asked → 10 mi, 1.25 → 3 mi), and scaling from one side
 * keeps overshooting. A size that was already tried is not asked for again.
 */
async function fitDistance(
  targetMiles: number,
  toleranceMiles: number,
  requestRoute: (meters: number) => Promise<GraphHopperRoute>,
  /** Routes other fits of this stage have already found; a first try that repeats one stops there. */
  seen?: Set<string>
): Promise<Candidate> {
  let requestedMeters = targetMiles * METERS_PER_MILE
  let best: GraphHopperRoute | null = null
  let calls = 0
  const tried: { meters: number; miles: number }[] = []

  for (let i = 0; i <= MAX_DISTANCE_CORRECTIONS; i++) {
    // A later correction failing (budget spent, no route) still leaves the best so far.
    const route = await requestRoute(requestedMeters).catch((error) => {
      if (!best) throw error
      return null
    })
    if (!route) break
    calls++
    if (!best || Math.abs(route.distance - targetMiles) < Math.abs(best.distance - targetMiles)) {
      best = route
    }
    if (Math.abs(route.distance - targetMiles) <= toleranceMiles || route.distance <= 0) break
    if (seen) {
      const signature = routeSignature(route)
      // Another seed already found this loop at this size, and its fit is correcting from it.
      if (i === 0 && seen.has(signature)) break
      seen.add(signature)
    }
    tried.push({ meters: requestedMeters, miles: route.distance })
    const next = nextFitSize(tried, targetMiles) ?? requestedMeters * Math.min(2, Math.max(0.5, targetMiles / route.distance))
    if (tried.some((t) => Math.abs(t.meters - next) <= next * FIT_SAME_SIZE)) break
    requestedMeters = next
  }

  return { route: best!, calls }
}

/** The size between the closest short and long tries, when there are both. */
function nextFitSize(tried: { meters: number; miles: number }[], targetMiles: number): number | null {
  const short = tried.filter((t) => t.miles < targetMiles).sort((a, b) => b.miles - a.miles)[0]
  const long = tried.filter((t) => t.miles > targetMiles).sort((a, b) => a.miles - b.miles)[0]
  if (!short || !long || short.meters === long.meters) return null
  const next = short.meters + ((targetMiles - short.miles) * (long.meters - short.meters)) / (long.miles - short.miles)
  const [low, high] = [Math.min(short.meters, long.meters), Math.max(short.meters, long.meters)]
  // A longer request that came back shorter: the length isn't monotonic here, so split the difference.
  return next > low && next < high ? next : (low + high) / 2
}

function routeSignature(route: GraphHopperRoute): string {
  const [lat, lng] = route.coordinates[Math.floor(route.coordinates.length / 2)] ?? [0, 0]
  return `${route.distance.toFixed(2)}:${lat.toFixed(4)},${lng.toFixed(4)}`
}

/**
 * For routes whose length jumps as they grow (waypoints snapping to different fountains),
 * try several sizes at once instead of correcting iteratively. Keeps every size within
 * tolerance, or the closest one if none is.
 */
async function scanDistance(
  targetMiles: number,
  toleranceMiles: number,
  requestRoute: (miles: number) => Promise<GraphHopperRoute>
): Promise<Candidate[]> {
  const settled = await Promise.allSettled(DISTANCE_SCAN_SCALES.map((scale) => requestRoute(targetMiles * scale)))
  const routes = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  if (routes.length === 0) throw (settled[0] as PromiseRejectedResult).reason
  const calls = DISTANCE_SCAN_SCALES.length
  const fitting = routes.filter((route) => Math.abs(route.distance - targetMiles) <= toleranceMiles)
  if (fitting.length > 0) return fitting.map((route) => ({ route, calls }))
  const closest = routes.reduce((a, b) =>
    Math.abs(a.distance - targetMiles) <= Math.abs(b.distance - targetMiles) ? a : b
  )
  return [{ route: closest, calls }]
}

/** start → places → start, with the outbound path discouraged on the way back so it forms a loop. */
async function loopThroughPlaces(
  start: [number, number],
  places: Constraints['include_places'] & object,
  gh: Router,
  modelInput: RunCustomModelInput
): Promise<Candidate> {
  const placePoints = places.map((p) => [p.location.lat, p.location.lng] as [number, number])
  const outbound = await gh.pointToPoint(modelInput, [start, ...placePoints])
  const outboundLine = outbound.coordinates.map(([lat, lng]) => [lng, lat] as [number, number])
  const inbound = await gh.pointToPoint(
    {
      ...modelInput,
      discourage_areas: corridorPolygons([outboundLine], RETURN_LEG_DISCOURAGE_HALF_WIDTH_M, MAX_CORRIDOR_POLYGONS),
    },
    [placePoints[placePoints.length - 1], start]
  )
  return { route: concatRoutes(outbound, inbound), calls: 2 }
}

/**
 * Route waypoint to waypoint one leg at a time, discouraging the paths already run so the
 * loop doesn't keep retracing them. Spurs that must be retraced (a fountain at the end of
 * a park path) still are, since discouraged paths stay usable.
 */
async function routeLegsWithoutReuse(
  points: [number, number][],
  gh: Router,
  modelInput: RunCustomModelInput,
  halfWidthMeters = RETURN_LEG_DISCOURAGE_HALF_WIDTH_M
): Promise<GraphHopperRoute> {
  const firstLeg = await gh.pointToPoint(modelInput, points.slice(0, 2))
  return extendWithoutReuse(firstLeg, points.slice(1), gh, modelInput, halfWidthMeters)
}

/**
 * The engine's round trip counts the far sidewalk of a road as a different way home, so
 * its "loop" can be one road run both ways. When it is, route to the loop's far point and
 * come home with that whole road discouraged, and keep whichever retraces less.
 */
async function asTrueLoop(
  loop: GraphHopperRoute,
  start: [number, number],
  gh: Router,
  modelInput: RunCustomModelInput
): Promise<GraphHopperRoute> {
  const retraced = analyzeOverlap(loop).total_ratio
  if (retraced <= MAX_ROUND_TRIP_RETRACE) return loop

  let farPoint = start
  let farMiles = 0
  for (const [lat, lng] of loop.coordinates) {
    const miles = haversineDistance(start[0], start[1], lat, lng)
    if (miles > farMiles) {
      farMiles = miles
      farPoint = [lat, lng]
    }
  }
  if (farMiles === 0) return loop

  const rerouted = await routeLegsWithoutReuse([start, farPoint, start], gh, modelInput, SAME_ROAD_HALF_WIDTH_M).catch(
    () => null
  )
  return rerouted && analyzeOverlap(rerouted).total_ratio < retraced ? rerouted : loop
}

/** Continues `route` through `points` (the first is where it ends), as routeLegsWithoutReuse. */
async function extendWithoutReuse(
  route: GraphHopperRoute,
  points: [number, number][],
  gh: Router,
  modelInput: RunCustomModelInput,
  halfWidthMeters = RETURN_LEG_DISCOURAGE_HALF_WIDTH_M
): Promise<GraphHopperRoute> {
  for (let i = 1; i < points.length; i++) {
    const runSoFar = route.coordinates.map(([lat, lng]) => [lng, lat] as [number, number])
    const leg = await gh.pointToPoint(
      {
        ...modelInput,
        discourage_areas: corridorPolygons([runSoFar], halfWidthMeters, MAX_CORRIDOR_POLYGONS),
      },
      [points[i - 1], points[i]]
    )
    route = concatRoutes(route, leg)
  }
  return route
}

/** Stops this close together are one site (a park's three mapped toilets). */
const SAME_SITE_MILES = 0.25
/** Sites considered for chains of several stops, nearest first. */
const CHAIN_SITES = 4
/** Chains tried per request for several stops. */
const STOP_CHAINS = 2

/**
 * Orders of `count` separate stop sites to run through, best first: the ones whose
 * start → stops → start outline comes closest to the distance, without going past what a
 * stop is worth running long for.
 */
export function stopChains<Stop extends { lat: number; lng: number }>(
  start: { lat: number; lng: number },
  stops: Stop[],
  count: number,
  targetMiles: number
): Stop[][] {
  const miles = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) =>
    haversineDistance(a.lat, a.lng, b.lat, b.lng)
  const sites: Stop[] = []
  for (const stop of [...stops].sort((a, b) => miles(start, a) - miles(start, b))) {
    if (sites.length >= CHAIN_SITES) break
    if (sites.every((site) => miles(site, stop) > SAME_SITE_MILES)) sites.push(stop)
  }
  const choose = (from: Stop[], k: number): Stop[][] =>
    k === 0 ? [[]] : from.flatMap((stop, i) => choose(from.slice(i + 1), k - 1).map((rest) => [stop, ...rest]))
  const angle = (s: Stop) => bearing(start.lat, start.lng, s.lat, s.lng)
  return choose(sites, count)
    .map((group) => {
      // Visit them in order around the start, leaving and returning across the widest gap,
      // so the loop doesn't cross itself.
      const sorted = [...group].sort((a, b) => angle(a) - angle(b))
      const gaps = sorted.map((s, i) => (angle(sorted[(i + 1) % sorted.length]) - angle(s) + 360) % 360)
      const widest = gaps.indexOf(Math.max(...gaps))
      const chain = [...sorted.slice(widest + 1), ...sorted.slice(0, widest + 1)]
      const points = [start, ...chain, start]
      const outline = points.slice(1).reduce((sum, p, i) => sum + miles(points[i], p), 0)
      return { chain, routed: outline * CIRCUITY }
    })
    .filter((c) => c.routed <= targetMiles * (1 + STOP_DISTANCE_ALLOWANCE))
    .sort((a, b) => Math.abs(a.routed - targetMiles) - Math.abs(b.routed - targetMiles))
    .slice(0, STOP_CHAINS)
    .map((c) => c.chain)
}

interface ViaStopLoops<Stop> {
  stop: Stop
  /** Running distance from the start to the stop (through the earlier stops of a chain). */
  outbound_miles: number
  /** The route passes other stops on the way to this one. */
  chained: boolean
  candidates: Candidate[]
}

/**
 * Loops that run to a stop first, then come home a different way. Turning around on the
 * same roads is never offered as a loop: when the stop is about half the distance away,
 * that out-and-back is the only route that hits the mileage, and it isn't a loop.
 */
async function loopsViaStop<Stop extends { lat: number; lng: number }>(
  start: [number, number],
  stop: Stop,
  targetMiles: number,
  toleranceMiles: number,
  gh: Router,
  modelInput: RunCustomModelInput,
  /** Stops to pass, in order, on the way to `stop`. */
  earlier: { lat: number; lng: number }[] = []
): Promise<ViaStopLoops<Stop>> {
  const stopPoint: [number, number] = [stop.lat, stop.lng]
  const outbound = await routeLegsWithoutReuse(
    [start, ...earlier.map((s) => [s.lat, s.lng] as [number, number]), stopPoint],
    gh,
    modelInput
  )
  const result: ViaStopLoops<Stop> = { stop, outbound_miles: outbound.distance, chained: earlier.length > 0, candidates: [] }
  // Home from the last stop is about as far as getting there was, straight out; a chain
  // curves back, so its way home is shorter.
  const homeMiles = earlier.length > 0 ? haversineDistance(stop.lat, stop.lng, start[0], start[1]) * CIRCUITY : outbound.distance
  if (outbound.distance + homeMiles > targetMiles * (1 + STOP_DISTANCE_ALLOWANCE)) return result

  const spareMiles = targetMiles - outbound.distance - homeMiles
  const away = bearing(start[0], start[1], stop.lat, stop.lng)
  // Straight home by another way is the shortest loop through the stop: when the stop is
  // about half the distance away, anything longer overshoots what the runner asked for.
  const returns: [number, number][][] = [[stopPoint, start]]
  // Step off the outbound road and back, so the way home is a different street.
  for (const fraction of [0.35, 0.65]) {
    const at = outbound.coordinates[Math.floor(outbound.coordinates.length * fraction)]
    for (const side of [-90, 90]) {
      for (const offset of [0.45]) {
        returns.push([stopPoint, pointAtDistance(at[0], at[1], away + side, offset), start])
      }
    }
  }
  if (spareMiles > toleranceMiles) {
    for (const side of [-60, 60]) {
      for (const share of VIA_STOP_DETOUR_SHARES) {
        returns.push([
          stopPoint,
          pointAtDistance(stop.lat, stop.lng, away + side, (spareMiles * share) / CIRCUITY),
          start,
        ])
      }
    }
  }
  const settled = await Promise.allSettled(
    returns.map((points) => extendWithoutReuse(outbound, points, gh.scope(), modelInput, VIA_RETURN_HALF_WIDTH_M))
  )
  const routes = settled.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []))
  const loops = routes.filter((route) => analyzeOverlap(route).total_ratio < MAX_LOOP_RETRACE)
  const pool = loops.length > 0 ? loops : routes
  const fitting = pool.filter((route) => Math.abs(route.distance - targetMiles) <= toleranceMiles)
  const closest = pool
    .slice()
    .sort((a, b) => Math.abs(a.distance - targetMiles) - Math.abs(b.distance - targetMiles))
    .slice(0, 1)
  result.candidates = (fitting.length > 0 ? fitting : closest).map((route) => ({ route, calls: 3 }))
  return result
}

function concatRoutes(a: GraphHopperRoute, b: GraphHopperRoute): GraphHopperRoute {
  const offset = a.distance
  return {
    coordinates: [...a.coordinates, ...b.coordinates.slice(1)],
    distance: a.distance + b.distance,
    time_seconds: a.time_seconds + b.time_seconds,
    bbox: [
      Math.min(a.bbox[0], b.bbox[0]),
      Math.min(a.bbox[1], b.bbox[1]),
      Math.max(a.bbox[2], b.bbox[2]),
      Math.max(a.bbox[3], b.bbox[3]),
    ],
    segments: [...a.segments, ...b.segments],
    pois: [
      ...(a.pois ?? []),
      ...(b.pois ?? []).map((p) => ({ ...p, mile: Math.round((p.mile + offset) * 100) / 100 })),
    ],
    elevation: {
      points: [
        ...a.elevation.points,
        ...b.elevation.points.map((p) => ({
          ...p,
          distance_miles: Math.round((p.distance_miles + offset) * 1000) / 1000,
        })),
      ],
      total_gain_ft: a.elevation.total_gain_ft + b.elevation.total_gain_ft,
      total_loss_ft: a.elevation.total_loss_ft + b.elevation.total_loss_ft,
      max_elevation_ft: Math.max(a.elevation.max_elevation_ft, b.elevation.max_elevation_ft),
      min_elevation_ft: Math.min(a.elevation.min_elevation_ft, b.elevation.min_elevation_ft),
    },
    waypoints: [...a.waypoints, ...b.waypoints.slice(1)],
  }
}

function buildModelInput(
  start: { lat: number; lng: number },
  geo: GenerateRouteRequest['geocoded_constraints'],
  surfacePrefs: RunCustomModelInput['surface_preferences'],
  elevationPref: string | null,
  avoidedSections: AvoidedSection[]
): RunCustomModelInput {
  const avoidPlaceAreas = (geo?.avoid_places ?? []).flatMap((place) => {
    const radius = bboxRadiusMeters(place.location.bbox) ?? AVOID_PLACE_DEFAULT_RADIUS_M
    const startDistance =
      haversineDistance(start.lat, start.lng, place.location.lat, place.location.lng) * METERS_PER_MILE
    // Penalising the area the run starts in would only distort the first stretch.
    if (startDistance < radius) return []
    return [circlePolygon(place.location.lat, place.location.lng, radius)]
  })

  const avoidRoadCorridors = [
    ...(geo?.avoid_roads ?? []).filter((road) => road.lines && road.lines.length > 0).map((road) => road.lines!),
    ...avoidedSections.map((section) => [section.line]),
  ].map((lines) => corridorPolygons(lines, AVOID_ROAD_HALF_WIDTH_M, MAX_CORRIDOR_POLYGONS))

  const stayNearCorridors = (geo?.stay_near ?? []).flatMap((place) =>
    place.lines && place.lines.length > 0
      ? corridorPolygons(place.lines, STAY_NEAR_HALF_WIDTH_M, MAX_CORRIDOR_POLYGONS)
      : [circlePolygon(place.location.lat, place.location.lng, STAY_NEAR_FALLBACK_RADIUS_M)]
  )

  return {
    surface_preferences: surfacePrefs,
    elevation_preference: elevationPref,
    avoid_place_areas: avoidPlaceAreas,
    avoid_road_corridors: avoidRoadCorridors,
    stay_near_corridors: stayNearCorridors,
  }
}

/**
 * Points on a trail ([lng, lat] lines) about `straightMiles` from the start, one each way
 * along it, as [lat, lng]. Empty when the trail doesn't reach that far.
 */
function trailTurnarounds(lines: [number, number][][], start: [number, number], straightMiles: number): [number, number][] {
  const points = lines.flat().map(([lng, lat]) => ({
    point: [lat, lng] as [number, number],
    miles: haversineDistance(start[0], start[1], lat, lng),
    bearing: bearing(start[0], start[1], lat, lng),
  }))
  const inReach = points.filter((p) => p.miles <= straightMiles * 3)
  if (inReach.length === 0) return []
  // The trail's two directions from here: toward its far end, and away from it.
  const axis = inReach.reduce((far, p) => (p.miles > far.miles ? p : far)).bearing
  const sides = [true, false].map((forward) =>
    inReach.filter((p) => Math.abs(((p.bearing - axis + 540) % 360) - 180) < 90 === forward)
  )
  return sides.flatMap((side) => {
    if (side.length === 0) return []
    const best = side.reduce((a, b) => (Math.abs(a.miles - straightMiles) <= Math.abs(b.miles - straightMiles) ? a : b))
    return Math.abs(best.miles - straightMiles) <= straightMiles * 0.35 + 0.2 ? [best.point] : []
  })
}

/** Miles of a [lat, lng] route within `radiusMeters` of a point. */
function milesWithin(
  coordinates: [number, number][],
  center: { lat: number; lng: number },
  radiusMeters: number
): number {
  let miles = 0
  for (let i = 1; i < coordinates.length; i++) {
    const midLat = (coordinates[i - 1][0] + coordinates[i][0]) / 2
    const midLng = (coordinates[i - 1][1] + coordinates[i][1]) / 2
    if (haversineDistance(midLat, midLng, center.lat, center.lng) * METERS_PER_MILE > radiusMeters) continue
    miles += haversineDistance(coordinates[i - 1][0], coordinates[i - 1][1], coordinates[i][0], coordinates[i][1])
  }
  return miles
}

function bboxRadiusMeters(bbox?: [number, number, number, number]): number | null {
  if (!bbox) return null
  const diagonalMiles = haversineDistance(bbox[1], bbox[0], bbox[3], bbox[2])
  return Math.min(2000, Math.max(200, (diagonalMiles * METERS_PER_MILE) / 2))
}

/** Distinct routes inside the option window that pass every check (and reach the stops asked for). */
function distinctPassing(evaluated: EvaluatedCandidate[], requireStops: boolean): number {
  const passing = evaluated
    .filter(
      (c) =>
        c.outside_window_miles === 0 && !c.hard_failure && !c.shape_failure && (!requireStops || c.meets_requested_stops)
    )
    .sort(compareCandidates)
  return pickDistinct(passing, (c) => c.coordinates, WANTED_OPTIONS).length
}

/**
 * Retracing that most loops from this start share (the only bridge over a river, one
 * underpass) is the network's doing, not the route's. When it is modest, it becomes a
 * warning instead of a failure, so the route can be offered. It still ranks below loops
 * that don't retrace.
 */
function forgiveSharedRetracing(evaluated: EvaluatedCandidate[]): void {
  const pool = evaluated.filter((c) => c.outside_window_miles === 0 && !c.hard_failure && c.overlap)
  const retracing = pool.filter((c) => c.overlap!.mid_points.length > 0)
  if (retracing.length < 2) return
  for (const candidate of retracing) {
    const overlap = candidate.overlap!
    if (!candidate.shape_failure || overlap.mid_ratio > MAX_FORGIVEN_RETRACE) continue
    const others = retracing.filter((other) => other !== candidate)
    const sharing = others.filter((other) => sharedRetracing(overlap, other.overlap!) >= SHARED_RETRACE_SHARE).length
    if (sharing < Math.ceil(others.length / 2)) continue
    const score = candidate.generated.score
    if (!score || !score.failures.every(isShapeFailure) || !score.failures.some((f) => f.includes('doubles back'))) continue
    const miles = (overlap.mid_ratio * candidate.generated.distance_miles) / 2
    score.failures = []
    score.warnings.push(
      `Runs about ${formatDistance(Math.max(0.1, miles), candidate.units)} both ways mid-run — every loop I found from here does, so it looks like the only way through`
    )
    candidate.shape_failure = false
  }
}

/** The corners after the start of a regular polygon of the given perimeter, as [lat, lng]. */
function polygonCorners(
  start: [number, number],
  perimeterMiles: number,
  sides: number,
  headingDeg: number
): [number, number][] {
  const side = perimeterMiles / sides
  const corners: [number, number][] = []
  let [lat, lng] = start
  let heading = headingDeg
  for (let i = 0; i < sides - 1; i++) {
    ;[lat, lng] = pointAtDistance(lat, lng, heading, side)
    corners.push([lat, lng])
    heading = (heading + 360 / sides) % 360
  }
  return corners
}

interface EvaluationContext {
    kind: RouteKind
    start: { lat: number; lng: number }
    plan: DistancePlan
    toleranceMiles: number
    /** The runner's pace in minutes per mile, when known. */
    pace: number | null
    surfacePrefs: RunCustomModelInput['surface_preferences']
    elevationPref: string | null
    lightingRequired?: boolean
    geo: GenerateRouteRequest['geocoded_constraints']
    /** Every road the runner asked to avoid, including ones with no geometry found. */
    avoidRoadNames: string[]
    needsContext: NeedsContext
    amenities: Amenity[]
    /** Every stop in reach of the start, offered as stops the runner can add. */
    areaAmenities: Amenity[]
    /** Stops the runner added from the map: always on the route, and going to them isn't doubling back. */
    addedStops?: StopPlace[]
    avoidedSections: AvoidedSection[]
    weather: RunWeather | null
    /** Set when it's windy enough for direction to matter. */
    windFrom: number | null
    /** Set when shade matters (asked for, or hot out). */
    shadeGrid: ShadeGrid | null
    /** Shade is being favoured because of the heat, not because the runner asked. */
    autoShade: boolean
    /** Run-history cells near the start; null when the runner hasn't imported any. */
    familiar: Set<CellKey> | null
    /** Set when lighting matters (asked for, or dark out) and the data is there. */
    litGrid: LitGrid | null
    units: DistanceUnit
}

function evaluate(candidate: Candidate, ctx: EvaluationContext): EvaluatedCandidate {
  const located = locateAmenities(candidate.route.coordinates, candidate.route.distance, ctx.amenities)
  // A stop the runner added is on the route even when its building sits back from the path.
  const added = (ctx.addedStops ?? [])
    .filter((stop) => !located.some((p) => p.type === stop.type && p.lat === stop.lat && p.lng === stop.lng))
    .map((stop) => ({
      ...stop,
      mile: Math.round(closestOnRoute(candidate.route.coordinates, candidate.route.distance, stop).mile * 100) / 100,
    }))
  const amenityPois = [...located, ...added].sort((a, b) => a.mile - b.mile)
  const route: GraphHopperRoute =
    amenityPois.length > 0
      ? {
          ...candidate.route,
          pois: [...(candidate.route.pois ?? []), ...amenityPois].sort((a, b) => a.mile - b.mile),
        }
      : candidate.route
  const { needs } = ctx.needsContext
  // Going in and out of a stop or a place the runner asked for is not doubling back.
  const detourPoints: Array<{ lat: number; lng: number }> = [
    ...amenityPois.filter((p) => (p.type === 'water' ? needs.water : needs.restroom)),
    ...(ctx.addedStops ?? []),
    ...(ctx.geo?.include_places ?? []).map((place) => place.location),
  ]
  const { breakdown } = classifyRoute(route.segments)
  const score = scoreRoute(route, {
    surface_preferences: ctx.surfacePrefs,
    elevation_preference: ctx.elevationPref ?? undefined,
    avoid_road_names: ctx.avoidRoadNames,
    lighting_required: ctx.lightingRequired,
    elevation: route.elevation,
    expect_loop: ctx.kind === 'loop',
    detour_points: detourPoints,
    units: ctx.units,
  })

  const missedPlaces = (ctx.geo?.include_places ?? []).filter(
    (place) =>
      !route.coordinates.some(
        ([lat, lng]) =>
          haversineDistance(lat, lng, place.location.lat, place.location.lng) <= INCLUDE_PLACE_PASS_MILES
      )
  )
  for (const place of missedPlaces) {
    score.warnings.push(`Route doesn't pass ${place.name}`)
  }
  // Sidewalks and sidepaths along a road are usually unnamed, so check geometry, not just names.
  for (const road of ctx.geo?.avoid_roads ?? []) {
    const miles = road.lines ? milesAlongLines(route.coordinates, road.lines, AVOID_ROAD_HALF_WIDTH_M) : 0
    if (miles >= MARKED_SECTION_TOLERANCE_MILES && !score.failures.some((f) => f.includes(road.name))) {
      score.failures.push(`Route runs along ${road.name} for ${formatDistance(miles, ctx.units)}, which you asked to avoid`)
    }
  }
  // A river or canal is never a street name, so "stay near" is judged by where the route runs.
  for (const place of ctx.geo?.stay_near ?? []) {
    const near = place.lines?.length
      ? milesAlongLines(route.coordinates, place.lines, STAY_NEAR_HALF_WIDTH_M)
      : milesWithin(route.coordinates, place.location, STAY_NEAR_FALLBACK_RADIUS_M)
    const share = route.distance > 0 ? near / route.distance : 0
    if (share < STAY_NEAR_MIN_SHARE) {
      score.warnings.push(
        near < 0.1
          ? `Route doesn't pass near ${place.name}`
          : `Only ${Math.round(share * 100)}% of the route is near ${place.name}`
      )
    }
  }
  for (const place of ctx.geo?.avoid_places ?? []) {
    const radius = bboxRadiusMeters(place.location.bbox) ?? AVOID_PLACE_DEFAULT_RADIUS_M
    const startMeters =
      haversineDistance(ctx.start.lat, ctx.start.lng, place.location.lat, place.location.lng) * METERS_PER_MILE
    if (startMeters < radius) continue
    const inside = milesWithin(route.coordinates, place.location, radius)
    if (inside >= MARKED_SECTION_TOLERANCE_MILES) {
      score.failures.push(`Route runs through ${place.name} for ${formatDistance(inside, ctx.units)}, which you asked to avoid`)
    }
  }
  for (const section of milesOnSections(route.coordinates, ctx.avoidedSections)) {
    if (section.miles >= MARKED_SECTION_TOLERANCE_MILES) {
      score.failures.push(`Route uses ${formatDistance(section.miles, ctx.units)} of ${section.name}, which you marked to avoid`)
    }
  }

  const shadeShare = ctx.shadeGrid ? routeShadeShare(ctx.shadeGrid, route.coordinates) : null
  const windBalance = ctx.windFrom != null ? headwindBalance(route.coordinates, ctx.windFrom) : null
  const familiarShareOfRoute = ctx.familiar ? familiarShare(route.coordinates, ctx.familiar) : null
  const lighting = ctx.litGrid ? routeLighting(ctx.litGrid, route.coordinates) : null
  const needsAssessment = assessRunnerNeeds(route, ctx.needsContext, {
    shade_share: shadeShare,
    familiar_share: familiarShareOfRoute,
    lit_share: lighting?.lit_share ?? null,
  })
  // What the runner asked for comes before general notes, since the chat shows the first one.
  score.warnings.unshift(...needsAssessment.warnings)
  const passes = (type: 'water' | 'restroom', wanted: number | null | undefined) =>
    countStops(route.pois ?? [], type, route.distance, { early: type === 'restroom' && !!needs.restroom_within_miles }) >=
    Math.max(1, wanted ?? 1)
  const meetsRequestedStops =
    (!needs.water || passes('water', needs.water_stops)) && (!needs.restroom || passes('restroom', needs.restroom_stops))

  const validation = validateRoute(score)
  const overlap = ctx.kind === 'loop' ? analyzeOverlap(route, detourPoints) : null
  const error = distanceError(ctx.plan, route.distance)
  const assembled = assembleRouteResponse(
    route,
    route.waypoints,
    candidate.calls,
    undefined,
    route.elevation,
    score,
    breakdown,
    ctx.units
  )
  const generated = assembled.route!
  if (ctx.pace) generated.estimated_minutes = Math.round(generated.distance_miles * ctx.pace)
  // The reply describes the route that was built, not the request.
  generated.summary = describeRoute(ctx.kind, generated, ctx.pace, ctx.units)
  const hasWater = route.pois?.some((p) => p.type === 'water') ?? false
  generated.highlights = [
    ...(ctx.weather ? [describeWeather(ctx.weather, windBalance)] : []),
    ...(lighting
      ? [describeLighting(lighting), ...(ctx.weather?.dark ? [describeDark(ctx.weather, true)] : [])]
      : ctx.weather?.dark
        ? [describeDark(ctx.weather, false)]
        : []),
    ...(hasWater && isFountainOffSeason(ctx.weather) ? [FOUNTAINS_OFF_NOTE] : []),
    ...(shadeShare != null ? [describeShade(shadeShare, ctx.autoShade ? ctx.weather : null)] : []),
    ...(familiarShareOfRoute != null ? [describeNovelty(familiarShareOfRoute)] : []),
    ...(generated.highlights ?? []),
  ]
  // A stop by the start or finish isn't worth adding: the runner is there anyway.
  const offered = usableStops(nearbyStops(route.coordinates, route.distance, ctx.areaAmenities), route.distance)
  if (offered.length > 0) generated.nearby_stops = offered
  const missing = (['water', 'restroom'] as const).filter((type) =>
    type === 'water' ? needs.water && !passes('water', needs.water_stops) : needs.restroom && !passes('restroom', needs.restroom_stops)
  )
  if (missing.length > 0) generated.missing_stops = missing
  if (ctx.addedStops?.length) generated.added_stops = ctx.addedStops

  return {
    generated,
    coordinates: route.coordinates,
    wind_penalty: windBalance != null ? (1 - windBalance) / 2 : 0,
    hard_failure: !validation.passed && !validation.shape_only,
    shape_failure: !validation.passed && validation.shape_only,
    overlap,
    units: ctx.units,
    passes_include_places: missedPlaces.length === 0,
    meets_requested_stops: meetsRequestedStops,
    within_tolerance: error <= ctx.toleranceMiles,
    distance_error_miles: error,
    outside_window_miles: milesOutsideWindow(ctx.plan, route.distance),
    backtrack_ratio: overlap ? overlapCost(overlap) : 0,
    needs_penalty: needsAssessment.penalty,
    overall_score: score.overall,
  }
}

function compareCandidates(a: EvaluatedCandidate, b: EvaluatedCandidate): number {
  if (a.hard_failure !== b.hard_failure) return a.hard_failure ? 1 : -1
  if (a.passes_include_places !== b.passes_include_places) return a.passes_include_places ? -1 : 1
  if (a.meets_requested_stops !== b.meets_requested_stops) return a.meets_requested_stops ? -1 : 1
  if (a.within_tolerance !== b.within_tolerance) return a.within_tolerance ? -1 : 1
  // Of routes that run long to reach a stop, the one that overruns least.
  const overrunA = Math.round(a.outside_window_miles / OVERRUN_BUCKET_MILES)
  const overrunB = Math.round(b.outside_window_miles / OVERRUN_BUCKET_MILES)
  if (overrunA !== overrunB) return overrunA - overrunB
  // What the runner explicitly asked for (few stops, water, shade…) outranks loop shape:
  // a detour to the only fountain beats a clean loop with no water.
  const needsA = Math.round(a.needs_penalty / 0.5)
  const needsB = Math.round(b.needs_penalty / 0.5)
  if (needsA !== needsB) return needsA - needsB
  if (a.shape_failure !== b.shape_failure) return a.shape_failure ? 1 : -1
  // Bucket so tiny overlap differences don't outrank a much better distance match.
  const backtrackA = Math.round(a.backtrack_ratio / 0.02)
  const backtrackB = Math.round(b.backtrack_ratio / 0.02)
  if (backtrackA !== backtrackB) return backtrackA - backtrackB
  const windA = Math.round(a.wind_penalty / 0.15)
  const windB = Math.round(b.wind_penalty / 0.15)
  if (windA !== windB) return windA - windB
  if (a.overall_score !== b.overall_score) return b.overall_score - a.overall_score
  return a.distance_error_miles - b.distance_error_miles
}

const SURFACE_WORDS: Record<string, string> = {
  trail: 'trail',
  greenway: 'greenway',
  sidewalk: 'sidewalk',
  residential: 'residential streets',
  residential_quiet: 'quiet streets',
  primary_road: 'main roads',
  highway: 'highway',
}
const KIND_WORDS: Record<RouteKind, string> = {
  loop: 'loop',
  out_and_back: 'out-and-back',
  point_to_point: 'point-to-point run',
}

/** One or two sentences on the route as built: length, shape, surfaces, main roads, time. */
function describeRoute(kind: RouteKind, route: GeneratedRoute, pace: number | null, units: DistanceUnit): string {
  const surfaces = Object.entries(route.surface_breakdown)
    .filter(([, share]) => share.percent >= 15)
    .sort((a, b) => b[1].percent - a[1].percent)
    .slice(0, 2)
    .map(([surface, share]) => `${SURFACE_WORDS[surface] ?? surface.replace(/_/g, ' ')} (${share.percent}%)`)
  const milesByName = new Map<string, number>()
  for (const feature of route.geojson.features) {
    const name = feature.properties?.name
    if (typeof name !== 'string' || !name || name === 'Unnamed') continue
    milesByName.set(name, (milesByName.get(name) ?? 0) + Number(feature.properties?.distance ?? 0))
  }
  const names = [...milesByName.entries()]
    .filter(([, miles]) => miles >= 0.2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([name]) => name)
  const along =
    names.length > 1 ? ` along ${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0] ? ` along ${names[0]}` : ''
  const time = `About ${formatDuration(route.estimated_minutes)}${pace ? ` at ${formatPaceIn(pace, units)}` : ' at an easy pace'}.`
  return `A ${formatDistance(route.distance_miles, units)} ${KIND_WORDS[kind]}${surfaces.length > 0 ? `, mostly ${surfaces.join(' and ')}` : ''}${along}. ${time}`
}

function clockTime(isoLocal: string): string {
  const hour = Number(isoLocal.slice(11, 13))
  const minute = isoLocal.slice(14, 16)
  return `${hour % 12 || 12}${minute && minute !== '00' ? `:${minute}` : ''} ${hour < 12 ? 'AM' : 'PM'}`
}

function describeDark(weather: RunWeather, lightingShown: boolean): string {
  const morning = Number(weather.time.slice(11, 13)) < 12
  const edge =
    morning && weather.sunrise
      ? ` (sunrise ${clockTime(weather.sunrise)})`
      : !morning && weather.sunset
        ? ` (sunset ${clockTime(weather.sunset)})`
        : ''
  return lightingShown
    ? `It will be dark at that hour${edge}. Lighting in OpenStreetMap is patchy, so check the route is lit where you need it`
    : `It will be dark at that hour${edge}. I have no street-lighting data here, so check this route is lit where you need it`
}

/** "pass 2 restrooms", "reach a water fountain"… for notes about what a route couldn't fit in. */
function stopsWanted(needs: RunnerNeeds): string {
  const part = (count: number | null | undefined, one: string, many: string) =>
    count && count > 1 ? `${count} ${many}` : `a ${one}`
  const parts = [
    ...(needs.water ? [part(needs.water_stops, 'water fountain', 'water stops')] : []),
    ...(needs.restroom ? [part(needs.restroom_stops, 'restroom', 'restrooms')] : []),
  ]
  const many = (needs.water_stops ?? 1) > 1 || (needs.restroom_stops ?? 1) > 1
  return `${many ? 'pass' : 'reach'} ${parts.join(' and ')}`
}

const FOUNTAINS_OFF_NOTE = 'Outdoor fountains are often shut off for winter — carry water or check before relying on one'

/** November to March, when park fountains in cold-winter regions are usually drained. */
function isFountainOffSeason(weather: RunWeather | null): boolean {
  const month = weather ? Number(weather.time.slice(5, 7)) : new Date().getMonth() + 1
  return month >= 11 || month <= 3
}

function describeWeather(weather: RunWeather, windBalance: number | null): string {
  const day =
    weather.day_offset === 0
      ? 'at'
      : weather.day_offset === 1
        ? 'for tomorrow at'
        : `for ${new Date(`${weather.time.slice(0, 10)}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' })} at`
  const when = `${day} ${clockTime(weather.time)}`
  const feels = Math.abs(weather.feels_like_f - weather.temperature_f) >= 3 ? ` (feels ${weather.feels_like_f}°F)` : ''
  const gusts = weather.gust_mph >= weather.wind_mph + 8 ? `, gusts ${weather.gust_mph}` : ''
  const rain = weather.precipitation_chance >= 40 ? `, ${weather.precipitation_chance}% chance of rain` : ''
  let text = `Forecast ${when}: ${weather.temperature_f}°F${feels}, wind ${weather.wind_mph} mph from the ${compassPoint(weather.wind_from_deg)}${gusts}${rain}`
  if (windBalance != null) {
    if (windBalance >= 0.15) text += ' — into the wind first, tailwind on the way home'
    else if (windBalance <= -0.15) text += " — tailwind first, so you'll face it on the way back"
    else text += ' — mostly a crosswind on this route'
  }
  return text
}

function describeShade(share: number, heat: RunWeather | null): string {
  const reason = heat ? ` (favoring shade: it'll feel like ${heat.feels_like_f}°F)` : ''
  return `About ${Math.round(share * 100)}% under mapped tree cover${reason}`
}

function describeNovelty(familiarShare: number): string {
  const fresh = Math.round((1 - familiarShare) * 100)
  if (fresh >= 95) return "All new ground — you haven't run any of this before"
  if (fresh <= 5) return "All on paths you've run before"
  return `About ${fresh}% new to you`
}

/** Different seeds occasionally converge on the same loop. */
function dedupe(candidates: Candidate[]): Candidate[] {
  const seen = new Set<string>()
  return candidates.filter(({ route }) => {
    const mid = route.coordinates[Math.floor(route.coordinates.length / 3)] ?? [0, 0]
    const key = `${route.distance.toFixed(2)}|${mid[0].toFixed(4)},${mid[1].toFixed(4)}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function friendlyError(error: unknown): string {
  if (error instanceof GraphHopperError && /point|snap/i.test(error.message)) {
    return `I found no runnable paths near that start. My map only covers ${coverageLabel()}, so starts outside it won't work — try a nearby address or park inside ${coverageLabel()}.`
  }
  if (error instanceof Error && /fetch failed|ECONNREFUSED|timeout/i.test(error.message)) {
    return 'The routing service is unavailable right now. Please try again in a moment.'
  }
  return 'Could not generate a route. Try a different location or distance.'
}
