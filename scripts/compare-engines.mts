/**
 * Side-by-side GraphHopper vs Valhalla comparison against a running dev server.
 *
 *   npm run dev                                   # in another terminal
 *   node --experimental-strip-types scripts/compare-engines.mts [--out results.json] [prompt …]
 *
 * Each prompt is parsed + geocoded once, then routed by both engines with identical
 * inputs. Valhalla's trace_attributes map-matches every returned route onto the same
 * OSM graph, so road-class and path shares are measured by one neutral judge rather
 * than by each engine's own labels.
 */

const APP_URL = process.env.APP_URL ?? 'http://localhost:3000'
const VALHALLA_URL = process.env.VALHALLA_URL ?? 'http://localhost:8002'
const DEFAULT_START = { lat: 39.9501, lng: -86.2616 }
const ENGINES = ['graphhopper', 'valhalla'] as const

const DEFAULT_PROMPTS = [
  '5 mile loop from Carmel Arts and Design District, mostly trails',
  '3 mile easy loop from Fishers Municipal Center on quiet streets',
  '6 mile loop from Monon Community Center that stays on the Monon Trail as much as possible',
  '4 mile loop from Carmel City Center avoiding Range Line Road',
  '8 mile loop from Holliday Park, flat, paved paths',
  '10k loop from downtown Zionsville',
  '4 mile out and back from Central Park Carmel',
  '5 mile loop from Fishers Heritage Park that passes Ritchey Woods',
  'Point to point run from Holliday Park to Broad Ripple Village',
]

type Engine = (typeof ENGINES)[number]
type Geocoded = {
  start: { lat: number; lng: number } | null
  geocoded_constraints: { avoid_roads?: Array<{ name: string }> } & Record<string, unknown>
}

interface EngineResult {
  engine: Engine
  ok: boolean
  error?: string
  distance_miles?: number
  distance_error_pct?: number
  latency_ms?: number
  /** Mid-route retracing; a shared start/end stem is reported separately as stem_pct. */
  backtrack_pct?: number
  stem_pct?: number
  off_road_pct?: number
  busy_road_pct?: number
  avoid_violations?: string[]
  overall_score?: number
}

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outFile = outIndex >= 0 ? args[outIndex + 1] : undefined
const prompts = outIndex >= 0 ? args.filter((_, i) => i !== outIndex && i !== outIndex + 1) : args
const results: Array<{ prompt: string; target_miles: number; results: EngineResult[] }> = []

for (const prompt of prompts.length > 0 ? prompts : DEFAULT_PROMPTS) {
  process.stdout.write(`\n▶ ${prompt}\n`)
  const parse = await postJson(`${APP_URL}/api/parse-prompt?geocode=true`, {
    prompt,
    conversation_history: [],
  })
  if (!parse.ok) {
    console.log(`  parse failed: ${parse.error}`)
    continue
  }
  const parsed = parse.body.parsed as Record<string, unknown>
  const geocoded = parse.body.geocoded as Geocoded
  const targetMiles = targetDistance(parsed)
  const start = geocoded.start ?? DEFAULT_START
  const avoidRoads = geocoded.geocoded_constraints.avoid_roads?.map((r) => r.name) ?? []
  const routeConstraints = parsed.constraints as { out_and_back?: boolean; point_to_point?: boolean } | undefined
  const isOutAndBack = routeConstraints?.out_and_back === true
  // A point-to-point run's length is set by the destination, not a target distance.
  const hasTarget = !(routeConstraints?.point_to_point && !(parsed.distance as { target_miles?: number })?.target_miles)

  const engineResults: EngineResult[] = []
  for (const engine of ENGINES) {
    const t0 = Date.now()
    const res = await postJson(`${APP_URL}/api/generate-route`, {
      parsed,
      start: { lat: start.lat, lng: start.lng },
      geocoded_constraints: geocoded.geocoded_constraints,
      interpretation: parse.body.interpretation,
      engine,
    })
    const latency = Date.now() - t0
    const route = res.body?.route as
      | { distance_miles: number; geojson: GeoJSON.FeatureCollection; score?: { overall: number } }
      | null
    if (!res.ok || !route) {
      engineResults.push({ engine, ok: false, error: res.error ?? (res.body?.error as string), latency_ms: latency })
      continue
    }

    const line = routeLine(route.geojson)
    const judged = await judge(line)
    engineResults.push({
      engine,
      ok: true,
      distance_miles: round(route.distance_miles, 2),
      distance_error_pct: hasTarget
        ? round((Math.abs(route.distance_miles - targetMiles) / targetMiles) * 100, 1)
        : undefined,
      latency_ms: latency,
      // Retracing is the point of an out-and-back, so it isn't a quality signal there.
      backtrack_pct: isOutAndBack ? undefined : round(overlapShares(line).mid * 100, 1),
      stem_pct: isOutAndBack ? undefined : round(overlapShares(line).stem * 100, 1),
      off_road_pct: judged ? round(judged.off_road * 100, 0) : undefined,
      busy_road_pct: judged ? round(judged.busy_road * 100, 0) : undefined,
      avoid_violations: judged
        ? avoidRoads.filter((name) => judged.names.some((n) => namesMatch(n, name)))
        : undefined,
      overall_score: route.score?.overall,
    })
  }

  results.push({ prompt, target_miles: targetMiles, results: engineResults })
  printPrompt(targetMiles, engineResults)
}

printSummary()
if (outFile) {
  const { writeFile } = await import('node:fs/promises')
  await writeFile(outFile, JSON.stringify(results, null, 2))
  console.log(`\nWrote ${outFile}`)
}

async function postJson(url: string, body: unknown) {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    })
    const json = (await res.json().catch(() => ({}))) as Record<string, unknown>
    const ok = res.ok && json.success !== false
    return { ok, body: json, error: ok ? undefined : ((json.error as string) ?? `HTTP ${res.status}`) }
  } catch (error) {
    return { ok: false, body: {} as Record<string, unknown>, error: (error as Error).message }
  }
}

function targetDistance(parsed: Record<string, unknown>): number {
  const d = parsed.distance as { target_miles?: number; min_miles?: number; max_miles?: number } | undefined
  if (d?.min_miles != null && d.max_miles != null) return (d.min_miles + d.max_miles) / 2
  return d?.target_miles ?? 5
}

function routeLine(geojson: GeoJSON.FeatureCollection): [number, number][] {
  const line: [number, number][] = []
  for (const feature of geojson.features) {
    if (feature.geometry.type !== 'LineString') continue
    for (const [lng, lat] of feature.geometry.coordinates) {
      const last = line[line.length - 1]
      if (!last || last[0] !== lng || last[1] !== lat) line.push([lng, lat])
    }
  }
  return line
}

/** Map-match the route onto Valhalla's graph and measure where it actually runs. */
async function judge(line: [number, number][]) {
  try {
    const res = await fetch(`${VALHALLA_URL}/trace_attributes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shape: line.map(([lon, lat]) => ({ lat, lon })),
        costing: 'pedestrian',
        shape_match: 'map_snap',
        filters: { attributes: ['edge.names', 'edge.road_class', 'edge.use', 'edge.length'], action: 'include' },
      }),
    })
    if (!res.ok) return null
    const data = (await res.json()) as {
      edges?: Array<{ names?: string[]; road_class?: string; use?: string; length?: number }>
    }
    const edges = data.edges ?? []
    const total = edges.reduce((sum, e) => sum + (e.length ?? 0), 0) || 1
    const offRoadUses = new Set(['footway', 'sidewalk', 'cycleway', 'path', 'pedestrian', 'track', 'bridleway', 'mountain_bike', 'pedestrian_crossing', 'steps'])
    const busyClasses = new Set(['motorway', 'trunk', 'primary', 'secondary'])
    let offRoad = 0
    let busy = 0
    for (const e of edges) {
      if (offRoadUses.has(e.use ?? '')) offRoad += e.length ?? 0
      else if (busyClasses.has(e.road_class ?? '')) busy += e.length ?? 0
    }
    return {
      off_road: offRoad / total,
      busy_road: busy / total,
      names: [...new Set(edges.flatMap((e) => e.names ?? []))],
    }
  } catch {
    return null
  }
}

/**
 * Share of the route (sampled every 20 m) that revisits ground covered ≥300 m earlier,
 * split into a shared start/end stem (acceptable) and mid-route retracing.
 */
function overlapShares(line: [number, number][]): { mid: number; stem: number } {
  const samples: [number, number][] = []
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]]
    const steps = Math.max(1, Math.round(meters(a, b) / 20))
    for (let s = 0; s < steps; s++) {
      samples.push([a[0] + ((b[0] - a[0]) * s) / steps, a[1] + ((b[1] - a[1]) * s) / steps])
    }
  }
  const firstSeen = new Map<string, number>()
  let mid = 0
  let stem = 0
  const n = samples.length
  samples.forEach(([lng, lat], i) => {
    const key = `${Math.round(lat * 5000)}:${Math.round(lng * 4000)}`
    const seen = firstSeen.get(key)
    if (seen == null) firstSeen.set(key, i)
    else if (i - seen > 15 && i < n - 15) {
      if (seen <= n * 0.2 && i >= n * 0.8) stem++
      else mid++
    }
  })
  return n > 0 ? { mid: mid / n, stem: stem / n } : { mid: 0, stem: 0 }
}

function meters([lng1, lat1]: [number, number], [lng2, lat2]: [number, number]): number {
  const toRad = Math.PI / 180
  const x = (lng2 - lng1) * toRad * Math.cos(((lat1 + lat2) / 2) * toRad)
  const y = (lat2 - lat1) * toRad
  return Math.sqrt(x * x + y * y) * 6_371_000
}

function namesMatch(routeName: string, userName: string): boolean {
  const core = (s: string) =>
    s
      .toLowerCase()
      .replace(/^(north|south|east|west|n|s|e|w)\.?\s+/, '')
      .replace(/\s+(road|rd|street|st|avenue|ave|drive|dr|boulevard|blvd|parkway|pkwy|lane|ln|way|trail)\.?$/, '')
      .replace(/[^a-z0-9]/g, '')
  return core(routeName) === core(userName)
}

function round(value: number, digits: number): number {
  const f = 10 ** digits
  return Math.round(value * f) / f
}

function printPrompt(targetMiles: number, engineResults: EngineResult[]) {
  console.log(`  target ${targetMiles.toFixed(1)} mi`)
  for (const r of engineResults) {
    if (!r.ok) {
      console.log(`  ${r.engine.padEnd(11)} FAILED (${r.latency_ms} ms): ${r.error}`)
      continue
    }
    console.log(
      `  ${r.engine.padEnd(11)} ${String(r.distance_miles).padStart(5)} mi (${r.distance_error_pct != null ? `±${r.distance_error_pct}%` : 'no target'})` +
        `  ${String(r.latency_ms).padStart(6)} ms  backtrack ${r.backtrack_pct != null ? `${r.backtrack_pct}% (+${r.stem_pct}% start/end)` : 'n/a'}` +
        `  paths ${r.off_road_pct ?? '?'}%  busy roads ${r.busy_road_pct ?? '?'}%` +
        `  score ${r.overall_score ?? '?'}` +
        (r.avoid_violations?.length ? `  ⚠ uses avoided: ${r.avoid_violations.join(', ')}` : '')
    )
  }
}

function printSummary() {
  console.log('\n══ Summary ══')
  for (const engine of ENGINES) {
    const rows = results.map((p) => p.results.find((r) => r.engine === engine)!).filter(Boolean)
    const ok = rows.filter((r) => r.ok)
    const avg = (pick: (r: EngineResult) => number | undefined) => {
      const values = ok.map(pick).filter((v): v is number => v != null)
      return values.length ? round(values.reduce((a, b) => a + b, 0) / values.length, 1) : '?'
    }
    console.log(
      `${engine.padEnd(11)} success ${ok.length}/${rows.length}` +
        `  dist err ${avg((r) => r.distance_error_pct)}%` +
        `  latency ${avg((r) => r.latency_ms)} ms` +
        `  backtrack ${avg((r) => r.backtrack_pct)}% (+${avg((r) => r.stem_pct)}% start/end)` +
        `  paths ${avg((r) => r.off_road_pct)}%` +
        `  busy ${avg((r) => r.busy_road_pct)}%` +
        `  score ${avg((r) => r.overall_score)}` +
        `  avoid violations ${ok.filter((r) => r.avoid_violations?.length).length}`
    )
  }
}
