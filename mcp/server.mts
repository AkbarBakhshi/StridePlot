/**
 * Runner Route as an MCP server, so Claude (Claude Code, Claude Desktop, any MCP client)
 * can plan runs with this app.
 *
 *   npm run dev                         # the app on localhost:3000, with `docker compose up -d`
 *   npm run mcp:smoke                   # start this server and call every tool once
 *
 * MCP clients start this file themselves (see .mcp.json) and talk to it over stdin/stdout,
 * so nothing here may write to stdout: log with console.error.
 *
 * It is a thin adapter over the app's HTTP API: /api/parse-prompt reads the request,
 * /api/generate-route builds the options. Routes are kept in memory under short ids
 * ("run-1") so later calls can refer to them; restarting the server forgets them.
 */
import { mkdir, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { McpServer, ResourceTemplate, type CallToolResult } from '@modelcontextprotocol/server'
import { serveStdio } from '@modelcontextprotocol/server/stdio'
import * as z from 'zod'
import type { ParseGeocodeResult } from '../src/lib/api.ts'
import { generateGPX } from '../src/lib/gpx.ts'
import { buildRouteFacts, formatRouteFacts } from '../src/lib/route-facts.ts'
import type { GenerateRouteRequest, GenerateRouteResponse, GeneratedRoute, ParsedRouteRequest } from '../src/lib/types.ts'

const APP_URL = process.env.RUNNER_ROUTE_URL ?? 'http://localhost:3000'
/** Where "near here" searches look when the runner gives no start: the app's default map centre. */
const DEFAULT_CENTER = parseLngLat(process.env.NEXT_PUBLIC_DEFAULT_CENTER) ?? { lat: 39.9501, lng: -86.2616 }
const GPX_DIR = process.env.RUNNER_ROUTE_GPX_DIR ?? path.join(os.homedir(), 'Downloads')
const KM_PER_MILE = 1.609344
/** Shorter stretches of another road are folded into the leg around them in route details. */
const MIN_LEG_MILES = 0.05

type Units = 'mi' | 'km'

/** A route option this server returned, with what's needed to change it or export it later. */
interface PlannedRoute {
  id: string
  route: GeneratedRoute
  request: GenerateRouteRequest
  parsed: ParsedRouteRequest
  startName: string | null
  units: Units
}

const routes = new Map<string, PlannedRoute>()
let nextRouteNumber = 1

// ---------------------------------------------------------------------------
// The server: tools (actions Claude calls), a resource (data a client can read),
// and a prompt (a reusable request the user picks, e.g. as a slash command).
// ---------------------------------------------------------------------------

function createServer(): McpServer {
  const server = new McpServer(
    { name: 'runner-route', version: '0.1.0' },
    {
      instructions:
        'Plans running routes on real streets and trails with the Runner Route app. Start with plan_run; ' +
        'pass a route_id from its answer to get_route_details, export_gpx, or as follow_up_of to change a route.',
    }
  )

  server.registerTool(
    'plan_run',
    {
      title: 'Plan a run',
      description:
        'Plan running routes from a description in plain words. Returns up to five options, best first, with distance, ' +
        'time, elevation, surfaces, roads, stops and warnings, each with a route_id. Understands distance or ' +
        'time ("45 minutes"), loops / out-and-back / point-to-point, surfaces ("mostly trails"), places to ' +
        'pass or avoid, hills, shade, lit streets, water and restroom stops, and the run time for weather. ' +
        'To change a route ("make it longer", "avoid Main St", "a different one"), pass its route_id as follow_up_of.',
      inputSchema: z.object({
        request: z
          .string()
          .min(3)
          .describe('The run in the runner\'s words, including where it starts, e.g. "5 mile loop from Carmel Arts & Design District, mostly trails"'),
        start: z
          .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
          .optional()
          .describe('Coordinates to start from when the request names no place ("from here")'),
        follow_up_of: z.string().optional().describe('route_id of an earlier option; the request then changes that route'),
        units: z.enum(['mi', 'km']).default('mi').describe('Unit for distances in the answer'),
        pace_minutes_per_mile: z.number().min(4).max(20).optional().describe("The runner's usual pace, for time estimates"),
      }),
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ request, start, follow_up_of, units, pace_minutes_per_mile }) => {
      const previous = follow_up_of ? routes.get(follow_up_of) : undefined
      if (follow_up_of && !previous) return toolError(`No route ${follow_up_of}. Plan a new run instead.`)

      const understood = await callApp<ParseGeocodeResult>('/api/parse-prompt?geocode=true', {
        prompt: request,
        conversation_history: [],
        user_location: start,
        user_home_lat: start?.lat,
        user_home_lng: start?.lng,
        previous_request: previous?.parsed ?? null,
        current_route: previous ? buildRouteFacts(previous.route, previous.startName) : null,
        now: new Date().toString(),
        pace_minutes_per_mile: pace_minutes_per_mile ?? null,
        units,
        proximity: start ?? previous?.request.start ?? DEFAULT_CENTER,
      })
      if (!understood.ok) return toolError(understood.error)
      const { parsed, interpretation, is_route_request, wants_different_route, geocoded } = understood.data

      // "What surfaces count as trail?" and the like: the parser answers without a route.
      if (!is_route_request) return text(interpretation)
      if (geocoded.coverage_error) return toolError(geocoded.coverage_error)

      const named = parsed.start_location?.address ?? parsed.start_location?.place_name
      if (!geocoded.start && named && parsed.start_location.type !== 'current') {
        return toolError(`Couldn't find "${named}" on the map. Try a fuller address or a nearby park.`)
      }
      const startPoint = geocoded.start ?? start ?? previous?.request.start
      if (!startPoint) {
        return toolError('The request names no start. Ask the runner where they start, then include it or pass `start`.')
      }
      const startName = geocoded.start?.display_name ?? (start ? null : previous?.startName ?? null)

      const generateRequest: GenerateRouteRequest = {
        parsed: parsed as unknown as Record<string, unknown>,
        start: { lat: startPoint.lat, lng: startPoint.lng },
        geocoded_constraints: geocoded.geocoded_constraints,
        end: geocoded.end ? { lat: geocoded.end.lat, lng: geocoded.end.lng, name: geocoded.end.display_name } : null,
        interpretation,
        // "A different one" re-seeds the same request; anything else starts over.
        variation: wants_different_route ? (previous?.request.variation ?? 0) + 1 : 0,
        pace_minutes_per_mile: pace_minutes_per_mile ?? null,
        units,
      }
      const generated = await callApp<GenerateRouteResponse>('/api/generate-route', generateRequest)
      if (!generated.ok) return toolError(generated.error)
      const { route, alternatives = [], notes = [], error } = generated.data
      if (!route) return toolError(error ?? 'No route found. Try another start or distance.')

      const options = [route, ...alternatives].map((option) => remember(option, generateRequest, parsed, startName, units))
      const lines = [
        startName ? `Start: ${startName}` : null,
        ...notes,
        geocoded.failed_geocodes.length > 0
          ? `Not found on the map, so ignored: ${geocoded.failed_geocodes.map((f) => f.raw_text).join(', ')}`
          : null,
        '',
        ...options.flatMap((option, i) => [
          `Option ${i + 1} — route_id: ${option.id}`,
          `  ${option.route.summary}`,
          `  ${formatRouteFacts(buildRouteFacts(option.route, null))}`,
          option.route.missing_stops?.length
            ? `  Short of requested stops: ${option.route.missing_stops.join(', ')} (get_route_details lists ones nearby)`
            : null,
        ]),
      ]
      return text(lines.filter((line) => line !== null).join('\n'))
    }
  )

  server.registerTool(
    'get_route_details',
    {
      title: 'Route details',
      description:
        'Everything about one planned route: the roads and trails in order with mileage, traffic lights, ' +
        'crossings, water and restrooms by mile, surfaces, elevation, warnings, and stops just off the route.',
      inputSchema: z.object({ route_id: z.string().describe('A route_id from plan_run') }),
      annotations: { readOnlyHint: true },
    },
    async ({ route_id }) => {
      const planned = routes.get(route_id)
      if (!planned) return toolError(`No route ${route_id}. Plan a run first.`)
      return text(describeRoute(planned))
    }
  )

  server.registerTool(
    'export_gpx',
    {
      title: 'Export GPX',
      description:
        'Save a planned route as a GPX file for a watch, Strava or Garmin Connect. Returns the file path.',
      inputSchema: z.object({
        route_id: z.string().describe('A route_id from plan_run'),
        directory: z.string().optional().describe(`Folder to save in; default ${GPX_DIR}`),
      }),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ route_id, directory }) => {
      const planned = routes.get(route_id)
      if (!planned) return toolError(`No route ${route_id}. Plan a run first.`)
      const folder = path.resolve(directory ?? GPX_DIR)
      const file = path.join(folder, `runner-route-${route_id}.gpx`)
      await mkdir(folder, { recursive: true })
      await writeFile(file, generateGPX(planned.route), 'utf8')
      return text(`Saved ${distanceIn(planned.route.distance_miles, planned.units)} route to ${file}`)
    }
  )

  // A resource template: every planned route is readable as GPX at runner-route://routes/{route_id}.gpx.
  // In Claude Code you can @-mention it; other clients can attach it to a conversation.
  server.registerResource(
    'route-gpx',
    new ResourceTemplate('runner-route://routes/{route_id}.gpx', {
      list: async () => ({
        resources: [...routes.values()].map((planned) => ({
          uri: `runner-route://routes/${planned.id}.gpx`,
          name: `${planned.id}.gpx`,
          title: `${distanceIn(planned.route.distance_miles, planned.units)} from ${planned.startName ?? 'the start'}`,
          mimeType: 'application/gpx+xml',
        })),
      }),
      complete: { route_id: (value) => [...routes.keys()].filter((id) => id.startsWith(value)) },
    }),
    { title: 'Planned route (GPX)', description: 'A route from plan_run as a GPX track', mimeType: 'application/gpx+xml' },
    async (uri, { route_id }) => {
      const planned = routes.get(String(route_id))
      if (!planned) throw new Error(`No route ${String(route_id)}`)
      return { contents: [{ uri: uri.href, mimeType: 'application/gpx+xml', text: generateGPX(planned.route) }] }
    }
  )

  // A prompt: shows up as /mcp__runner-route__long-run in Claude Code.
  server.registerPrompt(
    'long-run',
    {
      title: 'Plan a long run',
      description: 'Plan a long run, compare the options, and pick one with water and restrooms in mind',
      argsSchema: z.object({
        distance: z.string().describe('How far, e.g. "14 miles"'),
        start: z.string().describe('Where it starts, e.g. "Zionsville Town Hall"'),
        extras: z.string().optional().describe('Anything else, e.g. "mostly trails, two restroom stops"'),
      }),
    },
    ({ distance, start, extras }) => ({
      messages: [
        {
          role: 'user',
          content: {
            type: 'text',
            text:
              `Plan a long run of ${distance} from ${start}${extras ? `, ${extras}` : ''}. ` +
              'Use plan_run, then get_route_details on the two best options. Compare them on surface, hills, ' +
              'water and restroom stops, and traffic lights, recommend one in a few sentences, and offer to ' +
              'export it as GPX.',
          },
        },
      ],
    })
  )

  return server
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function remember(
  route: GeneratedRoute,
  request: GenerateRouteRequest,
  parsed: ParsedRouteRequest,
  startName: string | null,
  units: Units
): PlannedRoute {
  const planned = { id: `run-${nextRouteNumber++}`, route, request, parsed, startName, units }
  routes.set(planned.id, planned)
  return planned
}

/** POST to the app. Failures come back as a message for the model rather than a thrown error. */
async function callApp<T>(
  pathname: string,
  body: unknown
): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  let res: Response
  try {
    res = await fetch(new URL(pathname, APP_URL), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    })
  } catch (error) {
    console.error(`[runner-route-mcp] ${pathname}`, error)
    return { ok: false, error: `Runner Route isn't reachable at ${APP_URL}. Start it with \`npm run dev\` (and \`docker compose up -d\`).` }
  }
  const data = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) return { ok: false, error: data.error ?? `${pathname} failed with HTTP ${res.status}` }
  return { ok: true, data }
}

function text(body: string): CallToolResult {
  return { content: [{ type: 'text', text: body }] }
}

/**
 * A tool error the model sees and can act on (ask for a start, try another place),
 * as opposed to a protocol error, which means the call itself was malformed.
 */
function toolError(message: string): CallToolResult {
  return { content: [{ type: 'text', text: message }], isError: true }
}

function distanceIn(miles: number, units: Units): string {
  return units === 'km' ? `${(miles * KM_PER_MILE).toFixed(1)} km` : `${miles.toFixed(1)} mi`
}

const POI_LABELS: Record<string, string> = {
  traffic_signal: 'traffic light',
  crossing: 'road crossing',
  railway_crossing: 'railway crossing',
  water: 'water',
  restroom: 'restroom',
}

function describeRoute({ id, route, startName, units }: PlannedRoute): string {
  const at = (miles: number) => (units === 'km' ? `km ${(miles * KM_PER_MILE).toFixed(1)}` : `mi ${miles.toFixed(1)}`)
  const len = (miles: number) => distanceIn(miles, units)

  // Consecutive segments on the same road read as one leg, and a few metres of another
  // (a crosswalk, a driveway) don't break it up.
  const legs: Array<{ name: string; from: number; miles: number }> = []
  let travelled = 0
  for (const feature of route.geojson.features) {
    const miles = Number(feature.properties?.distance ?? 0)
    const raw = String(feature.properties?.name ?? '')
    const name = raw && raw !== 'Unnamed' ? raw : 'unnamed path'
    const last = legs[legs.length - 1]
    if (last && (last.name === name || miles < MIN_LEG_MILES)) last.miles += miles
    else legs.push({ name, from: travelled, miles })
    travelled += miles
  }
  // Crossings are counted under Stops; listing each one buries the water and restrooms.
  const landmarks = (route.pois ?? []).filter((poi) => poi.type !== 'crossing')

  const surfaces = Object.entries(route.surface_breakdown)
    .filter(([, s]) => s.miles > 0)
    .sort((a, b) => b[1].miles - a[1].miles)
    .map(([surface, s]) => `${surface} ${len(s.miles)} (${s.percent}%)`)
  const stops = route.stops
  const elevation = route.elevation_profile

  const sections = [
    [`Route ${id}: ${len(route.distance_miles)}, about ${route.estimated_minutes} min${startName ? `, from ${startName}` : ''}`, route.summary],
    ['Way:', ...legs.map((leg) => `  ${at(leg.from)}  ${leg.name} (${len(leg.miles)})`)],
    ['Surfaces:', `  ${surfaces.join(', ')}`],
    [
      'Elevation:',
      `  +${route.elevation_gain_ft} ft / -${route.elevation_loss_ft} ft` +
        (elevation ? `, ${elevation.min_elevation_ft}–${elevation.max_elevation_ft} ft` : ''),
    ],
    stops
      ? [
          'Stops:',
          `  ${stops.traffic_signals} traffic lights, ${stops.crossings} crossings, ${stops.railway_crossings} railway crossings; ` +
            `longest stretch without one ${len(stops.longest_uninterrupted_miles)}`,
        ]
      : [],
    landmarks.length
      ? ['Along the way:', ...landmarks.map((poi) => `  ${at(poi.mile)}  ${POI_LABELS[poi.type] ?? poi.type}${poi.name ? ` (${poi.name})` : ''}`)]
      : [],
    route.nearby_stops?.length
      ? [
          'Just off the route (not passed):',
          ...route.nearby_stops
            .slice(0, 8)
            .map((s) => `  ${at(s.mile)}  ${s.type}${s.name ? ` (${s.name})` : ''}, ${s.off_route_m} m off`),
        ]
      : [],
    route.highlights?.length ? ['Notes:', ...route.highlights.map((h) => `  ${h}`)] : [],
    [...(route.score?.failures ?? []), ...(route.score?.warnings ?? [])].length
      ? ['Warnings:', ...[...(route.score?.failures ?? []), ...(route.score?.warnings ?? [])].map((w) => `  ${w}`)]
      : [],
  ]
  return sections
    .filter((section) => section.length > 0)
    .map((section) => section.join('\n'))
    .join('\n\n')
}

function parseLngLat(value: string | undefined): { lat: number; lng: number } | null {
  const [lng, lat] = (value ?? '').split(',').map(Number)
  return Number.isFinite(lat) && Number.isFinite(lng) && value ? { lat, lng } : null
}

// One server instance per connection; stdio has exactly one connection.
serveStdio(createServer)
console.error(`[runner-route-mcp] ready, using the app at ${APP_URL}`)
