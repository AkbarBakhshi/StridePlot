# Functionality findings

See [README.md](README.md) for the legend ([live] / [code] / [check]), priorities, and the items already fixed. Line numbers are as of 2026-11-14, before those fixes; search for the symbol if a line has moved.

## Routing and scoring (GraphHopper path)

### R-08 Point-to-point: what is left — gap [code]
A destination now has its own field and the distance mismatch is reported (see README). Still open: several include places are visited in the order given, not the shortest; a loop is only fitted to the distance when there is one place to pass (`loopsViaStop`); and a point-to-point run cannot be padded to a requested distance.

### R-11 Surfaces: what is left — gap [live]
"Trails" now prefers unpaved paths, "sidewalks" prefers footways, and avoiding sidewalks or greenways has an effect. Still open: where there are no dirt trails (Carmel has none) a trails-only request returns greenway and sidewalk and every option trips the 40% avoided-surface failure; the reply should say there are none nearby instead. Avoiding `residential_quiet` still does nothing.

### R-14 "Busy road" is judged by road class alone — flaw [code]
`BUSY_ROAD` is primary or secondary (`graphhopper-custom-model.ts:51`), and tertiary roads are classified and labelled as "Road" along with them (`graphhopper-client.ts:300-303`). A 25 mph collector and a 45 mph arterial look the same. `max_speed` and `lanes` are GraphHopper encoded values that could be added to `graphhopper/config.yml:18` and used in the model. [check] whether GraphHopper 11 exposes sidewalk presence.

### R-15 Stop counts may undercount — [check]
Stops come only from GraphHopper's `crossing` path detail (`graphhopper-client.ts:229`), which reflects crossings mapped on the path being run. A route on the roadway through a signalised intersection may not register a light. Worth checking against a route you know; a fallback is to count where the route crosses primary and secondary lines from the named-lines index.

### R-17 Failures are routed by matching message text — flaw [code]
`validate-route.ts:28-47` looks for phrases such as "asked to avoid" and "miles of highway"; `isRequestCaveat` and `routeNotes` in `runner-needs.ts` order notes with a regex and the phrase "you asked for"; `friendlyError` in `graphhopper-route.ts` matches error strings. Rewording a message changes behaviour. Give failures and warnings a `code` and `severity` alongside the text. The U-05 fix made every note visible but still orders them this way.

### R-18 Elevation thresholds are absolute — flaw [live]
`scoreElevationMatch` (`score-route.ts:210`) calls a route flat under 30 ft/mi and hilly at 80 ft/mi or more. Plain Carmel loops measured 33–40 ft/mi, so a "flat" request scores 70 rather than 95 on ordinary ground, and "hilly" is close to unreachable in central Indiana, giving a permanent "flatter than requested" warning. Judge against the other candidates or the area instead. `mixed` has no effect on the router. [check] whether SRTM noise is inflating gain (`graphhopper/config.yml:20-24`).

### R-19 "Show me a different one" can repeat itself — minor [code]
It only bumps the seed (`store.ts:416`). Nothing discourages the routes already shown; their cells could be passed as a discourage area the way familiar ground is.

### R-22 Few options where the road network is thin: what is left — flaw [live]
Planned-corner loops, a later seed wave and forgiving shared retracing took a 20 mi loop from Carmel from two options to four or five (see README). West of Zionsville (39.952, -86.352) a 5 mi loop still offers two, now both clean, and costs 145 engine calls. There the failing candidates each double back somewhere different, so it isn't one bottleneck, and the round trips' lengths jump past the 5 mi window (3.1, 4.5, 6.6, 9.0 mi). Next: fit planned-corner loops by scanning sizes at once, as the stop circles do (`scanDistance`), instead of correcting one size at a time; and cut spurs from round trips at more than 15 m rejoin distance.

### R-23 Spurs at planned waypoints can remain — flaw [code]
Loops built leg by leg through planned points (`loopsViaStop` side points, `planAmenityLoop` circle targets) can run into a side street to reach a point and back out. Spur cutting (`withoutViaSpurs`) is applied to the engine's round trips and to the planned-corner loops added for R-22, because none of their via points is a stop; for stop loops a requested stop must not be cut. Passing the list of points that are real stops would let the cut apply to the rest. Such routes are ranked down for doubling back today.

## Prompt parser

### P-06 Parser robustness — flaw [code]
- `stop_reason` is not checked; a reply cut off at `max_tokens: 1024` (`parse.ts:54`) or a refusal is handled as if complete.
- Tool input is cast, not validated (`parse.ts:66`).
- Every failure — missing key, rate limit, overload — becomes "Failed to parse prompt" (`parse-prompt/route.ts:49`), with no hint whether retrying helps.

### P-07 Parsing is the slow step — performance [live]
2.3–4.0 s per prompt against 0.25–2.3 s for routing. Options: start geolocation and weather while parsing; show the parsed parameters as soon as they arrive; trim the per-turn payload (up to 20 history turns with route facts, plus the previous parameters as JSON). [check] whether the system prompt and tool schema are long enough to qualify for prompt caching before investing in it.

## Geocoding

### G-02 Intersections — [check]
"116th and Keystone" is sent to Mapbox Search Box as an address (`system-prompt.ts:36`), which handles intersections poorly. The local named-lines index could compute the crossing point directly.

### G-04 No timeouts — flaw [code]
The Mapbox fetch (`mapbox-geocoder.ts:108`) and the client's API calls (`api.ts`) have no timeout, so a stalled request leaves the spinner running indefinitely. `reverseGeocode` uses the legacy Geocoding v5 endpoint (`api.ts:22`).

### G-05 Weak matches for constraints are accepted silently — flaw [code]
A low-confidence start is announced to the runner (`store.ts`, `approximateStart`). A low-confidence include, avoid or stay-near place is used without comment.

### G-06 Stale script name — minor [code]
`amenities.ts:31` and `:52` tell the developer to run `npm run extract-amenities`; the script is `extract-osm-data`.

## Runner features

### F-01 Water data is still year-round — gap [code]
Routes with a fountain now carry a winter caveat from November to March. The data itself has no `seasonal` or `opening_hours`, so a route can still be built around a dry fountain.

### F-03 Run history is hard to build and stored fragilely — flaw [code]
- Import is manual GPX files, one export at a time from Strava or Garmin; no bulk archive, FIT or TCX, and no account link.
- Up to 150,000 cell strings (`run-history.ts:10`) sit in localStorage next to up to 20 saved routes of ~40 KB each (`profile-store.ts:8`). That approaches the storage quota, and the whole profile is re-serialised on every change. IndexedDB suits this better.
- History can only be cleared entirely; there is no list of runs and no undo for "Ran it".

### F-04 GPX export is bare — gap [code]
The export bugs are fixed (see README). Still missing: waypoints for water, restrooms and turns, and a TCX or FIT course for watches.

### F-05 Share links are not durable — flaw [code]
- Routes are held in a server-memory `Map` (`shared-route-store.ts`); a restart or redeploy kills every link, and it cannot work across instances.
- Payload validation is shallow and size is unbounded (`shared-route/route.ts:39-51`).
- The recipient cannot refine the route: no parameters or start travel with it (`store.ts:461-471`).
- If the recipient already has a conversation, the shared route replaces the map while the old chat stays on screen (`AppShell.tsx:63-90`).
- A failed fetch is only logged to the console (`AppShell.tsx:74-76`).

### F-06 Saved routes — gap [code]
No names or notes, the same "can't refine" limit as shared routes, a cap of 20, and they exist only in one browser.

### F-07 Remembered preferences are narrow — gap [code]
Pace, home and units are now kept in the profile (settings, or stated in a prompt). Usual distance and standing needs ("always include a restroom") still cannot be remembered, and home can only be set from a planned route's start, not typed in.

### F-08 Shade is a rough proxy — minor [code]
Woods count as full shade and any park as half (`extract-osm-data.mts:57-58`); street trees are not represented. Shade is favoured automatically at 80°F or above regardless of whether the run is after dark.

## API and platform

### A-01 The API is open — security [code]
No authentication, rate limiting or body-size limits on any route.
- `/api/parse-prompt` spends Anthropic credit for any caller, with caller-supplied history (`parse.ts:21-31`).
- `/api/generate-route` makes up to 160 GraphHopper calls per request (capped in the `Router` since 2026-11-15), and nothing limits how many requests arrive.
- `/api/shared-route` stores arbitrary JSON.

### A-02 Request bodies are not validated — flaw [code]
`generate-route/route.ts:16-28` checks only that `start` and `parsed` exist. `parsed` is `Record<string, unknown>`; `avoid_lines` and `familiar_cells` are unbounded. Distance is now checked (`distanceProblem` in `distance-plan.ts`); one schema shared by the parser tool definition and the route handler would cover the rest.

### A-03 Deployment assumptions — flaw [code]
- `maplibre-gl-worker/route.ts:6` reads from `node_modules` at runtime, which fails on standalone or serverless output unless the file is traced.
- `data/` (about 20 MB) is read from `process.cwd()` and must ship with the server.
- Caches and the share store assume a single long-lived process.
- GraphHopper needs a host with a 3 GB heap.
- `README.md` is still the create-next-app template.

### A-04 Dead code and leftovers — cleanup [code]
- Unreferenced: `src/lib/mock-data.ts`, `src/hooks/useRouteGeneration.ts`, `src/hooks/useMapInteraction.ts`, `src/components/shared/LoadingSpinner.tsx`.
- API routes with no caller in the app: `/api/route`, `/api/geocode-params`.
- `types.ts:3-29` (`RouteResponse`, `RouteSegment`, `ElevationPoint` as used by the mock).
- `mapbox.ts:67-70` layer constants: `RouteMap` hard-codes its own strings, although CLAUDE.md says it uses them.
- Store fields never read: `routeHistory` (grows for the whole session), `setHome`.
- `RouteCard` and `RouteActions` still take an `onRefine` prop nothing passes.
- `.env.local` holds `GITHUB_PAT` and `NEXT_PUBLIC_USE_MOCK`, which nothing reads. The file is gitignored, but an unused token is better removed.

### A-05 Test gaps — flaw [live]
What exists passes (130 unit tests and 13 route tests as of 2026-11-15). Not covered: the parser (no prompt → parameters regression set; P-01 to P-03 would be caught by one), store flows including cancel, geocoder selection, API routes, components. Route-quality tests need a live GraphHopper and are skipped without it.

### A-06 No record of requests — gap [code]
Errors go to `console.error`. `debug.elapsed_ms` and `iterations` are returned but not logged or shown. There is no log of prompt → parameters → result, which is the data needed to tune the parser and the ranking.

### A-07 Repository state — hygiene [live]
- 69 changed or untracked files on `main` and three commits; most of the GraphHopper work is uncommitted.
- The Valhalla image is pinned to `latest` (`docker-compose.yml:4`).
- CLAUDE.md says the map opens on Fishers/Carmel; `DEFAULT_CENTER` (`mapbox.ts:59`) is Zionsville, and that is where it opens.
