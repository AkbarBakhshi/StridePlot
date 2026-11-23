# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

```bash
npm run dev      # start dev server on localhost:3000
npm run build    # production build
npm run lint     # run ESLint
npm test         # Vitest unit tests (tests/unit, no services needed)
npm run test:routes      # route-quality regression tests against local GraphHopper (tests/routes; skipped if it's down)
docker compose up -d     # Valhalla (:8002) + GraphHopper (:8989) for the configured OSM region (Indiana by default)
npm run extract-osm-data # rebuild data/ from the OSM extract (~1 min for Indiana)
npm run setup-region -- north-america/us/ohio  # download another Geofabrik region, update .env, rebuild data/
npm run compare-engines  # GraphHopper vs Valhalla on sample prompts (needs dev server; APP_URL to override)
npm run check-parser-schema  # how many fields the parser's strict tool schema has room for (a few Haiku calls)
npm run mcp:smoke        # start the MCP server and call every tool, resource and prompt once (needs the dev server)
```

## Environment Variables

Required in `.env.local`:
- `ANTHROPIC_API_KEY` — used server-side by the NLP parser (`src/lib/parser/parse.ts`)
- `NEXT_PUBLIC_MAPBOX_TOKEN` — used client-side by reverse geocoding (`src/lib/api.ts`); also the fallback for Search Box
- `MAPBOX_ACCESS_TOKEN` — used server-side by the Search Box geocoder (`src/lib/geocoding/mapbox-geocoder.ts`); falls back to `NEXT_PUBLIC_MAPBOX_TOKEN`
- `NEXT_PUBLIC_MAP_STYLE_LIGHT` / `NEXT_PUBLIC_MAP_STYLE_DARK` — optional MapLibre style URLs. Defaults are OpenFreeMap Liberty and Dark (`https://tiles.openfreemap.org/styles/liberty` and `.../dark`), which serve Protomaps tiles with no key

Optional:
- `ROUTING_ENGINE` — `graphhopper` (default) or `valhalla`; a request's `engine` field overrides it
- `GRAPHHOPPER_URL` (default `http://localhost:8989`), `GRAPHHOPPER_PROFILE` (default `run`), `GRAPHHOPPER_API_KEY` (hosted GraphHopper only)
- `VALHALLA_URL` (default `http://localhost:8002`)
- `OVERPASS_URL` — OSM Overpass endpoint, only used when the local data files are missing (default public `overpass-api.de`, which is often down)
- `AMENITIES_FILE`, `SHADE_FILE`, `NAMED_LINES_FILE`, `LIT_FILE`, `COVERAGE_FILE` — override the `data/` file locations
- `RATE_LIMIT` (`on` / `off`; default on in production only), `PARSE_DAILY_LIMIT` (default 2000), `ROUTE_DAILY_LIMIT` (default 3000) — API rate limits (`src/lib/api-guard.ts`)
- `UPSTASH_REDIS_REST_URL` / `_TOKEN` or `KV_REST_API_URL` / `_TOKEN` — Upstash Redis (`src/lib/redis.ts`) for rate-limit counts and share links; both fall back to memory without it
- `SHARE_TTL_DAYS` — how long share links last (default 30)
- `NEXT_PUBLIC_FEEDBACK_FORM_URL` — replaces the Google Form behind the Feedback pop-up (`FEEDBACK_FORM_URL` in `src/lib/feedback.ts`, whose `FEEDBACK_FIELDS` question ids must then match); empty shows a placeholder
- `NEXT_PUBLIC_DEFAULT_CENTER` — `"lng,lat"` the map opens on when there is no saved view and no location (default Zionsville, IN)

Region (`.env`, written by `npm run setup-region`; read by docker compose, Next.js and the extraction script):
- `OSM_FILE` — OSM extract for GraphHopper and `extract-osm-data` (default `valhalla/custom_files/indiana-latest.osm.pbf`)
- `OSM_REGION_URL` — Geofabrik URL Valhalla builds tiles from
- `COVERAGE_LABEL` — region name in "the map covers …" errors (`src/lib/coverage.ts`; derived from `OSM_FILE` if unset)
- `DATA_DIR` — where `extract-osm-data` writes (default `data/`)

## Architecture

StridePlot (repo, package and localStorage keys: `runner-route`) is an AI-powered running route planner. The logo is `src/components/shared/Logo.tsx` (an SVG mark plus live text); the favicon is `src/app/favicon.ico`. A user describes a run in natural language; the app parses it, geocodes the constraints, generates scored route options, and draws them on a MapLibre map.

### Data flow

1. **User prompt** → `useAppStore.submitPrompt()` (`src/lib/store.ts`); `cancelRequest()` aborts it and returns the prompt to the input. Chat, current route, last parsed params and map-marked sections persist to localStorage (`runner-route-session`). Long-lived runner data — run history, remembered preferences, saved routes, pace, home, units — lives in a separate store (`src/lib/profile-store.ts`, `runner-route-profile`) that survives "new conversation".
2. **`POST /api/parse-prompt`** → calls Claude Haiku via strict tool use to extract a structured `ParsedRouteRequest` plus an `interpretation`. Follow-ups get the previous params and a facts summary of the route on the map, so "make it longer" / "avoid that road" / "a different one" modify the previous request. Remembered preferences ("never 116th St") are sent along; the route handler merges them into the parsed request (`src/lib/standing-preferences.ts`) so they can't be dropped, and removes ones the runner forgets (`remember_preferences.forget`) or overrides once (`skip_remembered`).
   The request also carries the runner's clock (`now`), pace, units, saved home and the map's centre. The strict tool schema is close to the API's grammar size limit: every field is required and has a plain type, with 0, -1, '', "none" or empty lists meaning "not given", normalised to null in `parser/normalize.ts`. Nullable unions and optional properties are what make the grammar large; `npm run check-parser-schema` reports the room left (3 plain fields on 2026-11-20). The reply shown to the runner is built from the route (`describeRoute` in `graphhopper-route.ts`), not from the parser's `interpretation`, which is only used for answers that don't produce a route.
3. **`?geocode=true`** → Mapbox Search Box resolves places (POIs, parks); named roads/trails/rivers come from the local index (`data/named-lines.*`), falling back to Overpass. A start outside the map (`isCovered` in `src/lib/coverage.ts`, from `data/coverage.json`) stops here with `coverage_error`; nothing else is looked up. `/api/generate-route` checks start and destination the same way before calling the engine.
4. **`POST /api/generate-route`** → GraphHopper (default) or Valhalla.
   - GraphHopper (`src/lib/orchestrator/graphhopper-route.ts`): seeded `round_trip` candidates fitted to the option distance window (`fitDistance` aims between the closest short and long tries, since round-trip lengths jump on thin networks), loops via the nearest requested stops, and loops through named places. Later stages run only while fewer than three distinct options pass every check: planned circles through stops, then loops through planned corners (a triangle or square; for thin networks), then a second wave of seeds. The `Router` caps a request at 160 engine calls and 20 s (`RoutingBudgetError`), stops repairing detours past 120 calls, and stages are skipped past 10 s. Retracing that most loops from a start share (one bridge over a river) is forgiven as a warning when modest (`forgiveSharedRetracing`, `sharedRetracing` in `loop-quality.ts`). Preferences, avoid/stay-near corridors, map-marked sections (`avoid_lines`), shade, lit streets and familiar ground (`familiar_cells`) are expressed as a per-request custom model. Candidates are ranked by hard failures, requested places, distance, runner needs, loop shape, then wind. The distance asked for ("5", "4–8", "under 3", "at least 6") becomes a target and a window in `src/lib/distance-plan.ts`; options that share most of their ground with a better one are dropped (`scoring/route-similarity.ts`), and failing alternatives are withheld when two clean options exist. Every engine request goes through the `Router` in that file: a route that leaves a road for a side street and rejoins it shortly after is requested again with the side trip closed (`scoring/detours.ts`), spurs to the engine's own turn-around points are cut out (`routing/cut-route.ts`), and a round trip that runs one road both ways is re-routed as a real loop (`asTrueLoop`). Unnamed sidewalks and greenways take the name of the nearest road within 50 m (`nearestRoadName` in `named-lines.ts`, whose index is built per ~2 km tile as routes reach it), so a sidepath along 116th Street is labeled 116th Street.
   - Valhalla (`generate-loop.ts`, `generate-out-and-back.ts`): synthetic waypoint loops, kept for comparison; it ignores the runner-needs features.
   - **Adding a stop** (`POST /api/add-stop`, `addStopToRoute`): every route lists the water and restrooms within 800 m it doesn't pass (`nearby_stops`) and the stop types it is short of (`missing_stops`). The map shows them faded when a requested stop is missing (or via the legend button); clicking one prices a side trip, and "Add to route" applies it. The server rebuilds the engine route from the route on the map (`routeFromGenerated`), splits it (`splitRoute` in `cut-route.ts`) at the best of a few nearby points, routes to the stop and back with the request's custom model, and evaluates it like a generated route. The store keeps the route before any added stop (`stopEdit`) so each can be removed.
5. **Map rendering** — `RouteMap` draws segments color-coded by `SurfaceType` using MapLibre GL layers on an OpenFreeMap (Protomaps) basemap, with a light pattern down the middle of most surfaces (`SURFACE_PATTERNS`: dashed trails, dotted sidewalks…) so colour isn't the only cue, plus POI icons (lights, crossings, water, restrooms) and dashed red sections the runner marked to avoid. Markers fall every mile or kilometre. Clicking a segment offers "Avoid this section". Light and dark mode each load their own style.

### Runner features

- **Stops** (`route-stops.ts`): traffic lights/crossings from GraphHopper details; "minimize stops" penalises crossings in the custom model.
- **Water & restrooms** (`geocoding/amenities.ts`, `route-amenities.ts`): from `data/amenities.json`; requested stops get dedicated loops (planned circles, plus "via" loops that run to each of the closest stops first along real paths); the pick keeps to the distance asked for, and when a requested stop can only be reached by running long (up to 20%) that route is offered as option 2 with a note; "restroom in the first N miles" is `restroom_within_miles`; "two restroom stops" / "water twice" are `restroom_stops` / `water_stops` (kept only above one), counted as passes at least a mile apart (`countStops`) and only away from the start and finish (`stopZones`: the first 20% up to 3 mi and the last 10% up to 1.5 mi; for "restroom in the first N miles" only the start itself), so a pin by a park's toilets isn't two stops at mile 0 and the finish; with loops run through a chain of separate stop sites (`stopChains` in `graphhopper-route.ts`); retracing to reach a requested stop counts as a detour, not doubling back (`scoring/loop-quality.ts`, which treats two passes within 45 m in opposite directions — the same path or the far sidewalk — as the same road).
- **Weather** (`weather.ts`): Open-Meteo forecast (free, no key) for the day and hour of the run (`run_day_offset`, `run_hour`, else the time-of-day word, else now), with sunrise and sunset so the route can say it will be dark; wind ≥ 10 mph turns the route into the wind first; feels-like ≥ 80°F favours shade.
- **Shade** (`shade.ts`, `grid-areas.ts`): tree cover grid in `data/shade-grid.json`, turned into preferred areas.
- **Lighting** (`lighting.ts`): ways tagged `lit=*` in `data/lit-grid.json` (~45 m cells; a cell beside a lit road counts, so its sidewalk does). "Well-lit" (`runner_needs.prefer_lit`) prefers lit ground in the custom model and ranks by lit share; a lit request or a run in the dark reports lit / unlit / unmapped shares. OSM tags lighting on few streets, so "unmapped" is common.
- **Units** (`units.ts`): miles or kilometres, chosen in settings. Everything is computed in miles and feet; the request's `units` makes the server write route text in that unit, and the client formats with the same helpers.
- **Run history** (`run-history.ts`): GPX imports and "Ran it" routes rasterised to ~40 m cells in the browser; only cells near the start are sent. Every route reports how much is new; "somewhere I haven't run" penalises familiar areas.
- **Runner needs** are assessed in `orchestrator/runner-needs.ts` and surfaced as warnings and `GeneratedRoute.highlights`.

### Deployment

`docs/deploy.md`: the app on Vercel at `https://strideplot.com` (forwards to `www`; also `https://stride-plot.vercel.app`, project `stride-plot`, deployed from `main` of `AkbarBakhshi/StridePlot`; functions in Washington, D.C., `iad1`), GraphHopper at `https://gh.strideplot.com` on a Hostinger KVM 2 in Boston (`<server-ip>`, Ubuntu 26.04 with Docker; 8 GB, ~$7–9/month prepaid as of 2026-11) behind Caddy; DNS in Namecheap (`deploy/graphhopper/`: HTTPS, and only requests with `?key=` matching `GRAPHHOPPER_API_KEY`). Valhalla isn't deployed.

### Routing engines

- GraphHopper config lives in `graphhopper/` (`config.yml`, `custom_models/run.json`); the graph cache is in `graphhopper/data/` (gitignored). Changing `config.yml` encoded values or the region requires deleting `graphhopper/data/graph-cache` and restarting the container.
- GraphHopper runs in flexible mode (no CH/LM), which is what allows per-request custom models.
- GraphHopper decides whether a road is inside a custom-model area from the road's two end points before looking at its shape. A U-shaped driveway whose ends are both on the main road is therefore never inside an area drawn around its loop; close those by road class within an area instead (`side_streets_closed_areas` in `graphhopper-custom-model.ts`).
- Both containers import the region in `OSM_FILE` / `OSM_REGION_URL` (Indiana by default); routes outside it fail.
- `scripts/compare-engines.mts` uses Valhalla `trace_attributes` as a neutral judge of both engines' routes.

### Local OSM data (`data/`, committed)

`scripts/extract-osm-data.mts` reads the OSM extract in three streaming passes and writes `amenities.json` (public water and restrooms), `shade-grid.json` (tree cover at ~110 m cells), `lit-grid.json` (ways tagged lit / unlit at ~45 m cells), `coverage.json` (OSM nodes per ~5 km cell; under 100 counts as outside the map) and `named-lines.json` + `.bin` (named roads/trails/rivers, simplified, Int32 coordinates). The grids share one format, read by `src/lib/cell-grid.ts`. Re-run it after changing region and commit the result: Vercel builds from git, and the files are bundled into the API routes. The app falls back to Overpass, or skips the feature, when files are missing.

### Key files

| Path | Purpose |
|------|---------|
| `src/lib/store.ts` | Zustand chat/route store (session) |
| `src/lib/profile-store.ts` | Zustand store for run history, remembered preferences, saved routes |
| `src/lib/types.ts` | All shared TypeScript types |
| `src/lib/parser/parse.ts` | Anthropic SDK call; forces `extract_route_params` tool use |
| `src/lib/parser/tool-definition.ts` | Tool schema passed to Claude |
| `src/lib/parser/normalize.ts` | The schema's "not given" values (0, -1, '', "none") → null |
| `src/lib/parser/system-prompt.ts` | System prompt for the route parser |
| `src/lib/standing-preferences.ts` | Remembered preferences: update, merge into requests |
| `src/lib/geocoding/mapbox-geocoder.ts` | Mapbox Search Box forward geocoding |
| `src/lib/geocoding/overpass.ts` | Road/trail line geometry by name (local index first, then Overpass) |
| `src/lib/geocoding/named-lines.ts` | Local named-line index lookup |
| `src/lib/geocoding/geocode-route-params.ts` | Geocodes all places/roads in a `ParsedRouteRequest` |
| `src/lib/routing/graphhopper-client.ts` | GraphHopper `/route` calls → engine-neutral `RouteResult` |
| `src/lib/routing/graphhopper-custom-model.ts` | Runner preferences → GraphHopper custom model |
| `src/lib/orchestrator/graphhopper-route.ts` | GraphHopper candidate generation, scoring and ranking |
| `src/lib/orchestrator/runner-needs.ts` | Stops, water, restrooms, shade, novelty → penalty + warnings |
| `src/lib/pace.ts` | Pace: default, validation, duration → distance, formatting |
| `src/lib/units.ts` | Miles or kilometres: distances, climbs, markers and paces as text |
| `src/lib/lighting.ts` | Lit-street grid: lighting at a point, a route's lit share, preferred areas |
| `src/lib/coverage.ts` | Region name and whether a point is inside the routing graph's extract |
| `src/lib/cell-grid.ts` | Reads the run-length cell grids in `data/` (shade, lighting, coverage) |
| `src/lib/parsed-summary.ts` | "What I understood" labels shown with each reply |
| `src/lib/route-traits.ts` | Labels that tell route options apart ("most paths", "fewest lights") |
| `src/lib/distance-plan.ts` | Requested distance → target, acceptable window, validation |
| `src/lib/scoring/score-route.ts` | Engine-independent route scoring |
| `src/lib/scoring/route-similarity.ts` | Shared-ground measure used to keep options distinct |
| `src/lib/scoring/detours.ts` | Finds side trips that leave a road and rejoin it shortly after |
| `src/lib/routing/cut-route.ts` | Cuts a spur out of a route, or splits one in two, shifting mile markers and elevation |
| `src/lib/api-guard.ts` | Rate limits per caller and per day, and request-size caps, for every API route |
| `src/components/shared/FeedbackButton.tsx` | The green Feedback button over the map (every layout) and its pop-up with the Google Form, pre-filled with the device, latest request and the town the run is in (`feedbackFormUrl` in `src/lib/feedback.ts`, town from `reverseGeocodeArea` in `src/lib/api.ts`) |
| `src/lib/rate-limits.ts` | The per-person limits, shared by `api-guard.ts` and the "Usage limits" section in Settings |
| `src/lib/shared-route-store.ts` | Share links in Redis (30 days) or memory: the route and the request behind it, so the link can be refined; checks on what may be stored. `openSharedRoute` in the store opens one in a new conversation |
| `src/app/api/add-stop/route.ts` | Side trip to a water fountain or restroom picked on the map |
| `src/lib/road-names.ts` | Road-name matching: county roads, route numbers, directions, abbreviations |
| `src/lib/scoring/avoided-sections.ts` | How far a route runs along marked sections / avoided roads |
| `src/lib/route-facts.ts` | Route summary fed back to the parser for follow-ups |
| `src/lib/mapbox.ts` | Map constants (basemap style URLs, surface colours, patterns and labels, POI colours) |
| `src/lib/map-symbols.ts` | POI icons drawn on a canvas, used by the map and its legend |
| `src/components/layout/AppShell.tsx` | Top-level layout: desktop sidebar + map, or mobile bottom-sheet (one is mounted, chosen by `useIsDesktop`). On phones the sheet shows a one-line route summary when collapsed, pins the route card between chat and prompt when open, opens halfway on a first visit, follows a drag on its handle and settles closed, half or full (`settleSheet` in `src/lib/sheet-snap.ts`; a tap opens or closes it), and becomes a left side panel when the phone is sideways (`SIDE_PANEL_QUERY`); its measured size is the map's inset, and header menus open as bottom panels (`PHONE_MENU` in `components/ui/menu-panel.ts`). On desktop, `focus` switches between the chat sidebar and map focus: a reply with a route turns to the map, a reply in words, an error or a new chat turns to the chat; "Minimize chat" (top-left of the map), the dock's "Expand chat" / "Open chat" and ⌘B / Ctrl+B switch by hand, with or without a route |
| `src/components/layout/MapDock.tsx` | Map focus on desktop: floating panel with the latest reply, the route card and the prompt; the map frames routes beside it (`leftInset`) and moves its legend right |
| `src/components/map/RouteMap.tsx` | MapLibre GL map; `ssr: false` via `next/dynamic` |
| `src/components/route/AppliedPreferences.tsx` | Removable chips: remembered preferences, run history, marked sections |
| `scripts/extract-osm-data.mts` | Builds `data/` from the OSM extract |
| `scripts/setup-region.mts` | Switches region: download, `.env`, extraction |

### UI stack

- **Tailwind CSS v4** (PostCSS plugin, no `tailwind.config.*`)
- **shadcn/ui** components in `src/components/ui/` — configured via `components.json`
- **next-themes** for dark mode
- **Zustand v5** for global state (no Context/Redux)
- **lucide-react** for icons

### Routing

App Router (`src/app/`). The only page is `/` → `AppShell`. API routes live under `src/app/api/`.

### Map rendering details

`RouteMap` is dynamically imported with `ssr: false` to avoid MapLibre SSR issues. The basemap is an OpenFreeMap style (Protomaps tiles, no API key); `mapStyleUrl` in `src/lib/mapbox.ts` picks Liberty or Dark, overridable with `NEXT_PUBLIC_MAP_STYLE_LIGHT` / `NEXT_PUBLIC_MAP_STYLE_DARK`. The default dark style is recolored in `src/lib/dark-map-style.ts` toward a Mapbox-like night map: medium-gray roads, darker buildings, white labels. MapLibre's worker is served from `src/app/maplibre-gl-worker/route.ts` because Next does not emit the file the library looks for beside its chunk. Segments are rendered as separate MapLibre sources/layers prefixed by constants in that file (`SEGMENT_SOURCE_PREFIX`, `SEGMENT_LAYER_PREFIX`). Each segment has an invisible wider hit layer for clicks. The map opens where the runner last left it (`runner-route-map-view` in localStorage, `src/lib/map-view.ts`; saved on every `moveend`, with the framed options' key so a reload keeps the view instead of re-framing the same route). Every load asks the browser for the runner's location (its prompt shows until they answer); only a first visit moves the map there, and not once they have moved the map or a route was framed; otherwise it stays on `DEFAULT_CENTER` (Zionsville, IN; `NEXT_PUBLIC_DEFAULT_CENTER`). The "Show my location" button under the zoom buttons (`components/map/locate-control.ts`, our own control: MapLibre's `GeolocateControl` greys out for good once location is blocked) asks the browser, flies to zoom 15 and drops a blue dot; when location is blocked it says so in one line, with the steps for that device behind "How to turn it on" (a page can't open the phone's settings, and the browser won't prompt again once blocked). The map and the chat share one location (`userLocation` in the store, `src/lib/location.ts`; session only): a request "from my current location" uses one found in the last 15 minutes, else asks the browser, and the map's blue dot follows whichever found it. A dropped pin still wins over it: the server's `Current location` start is ignored by `submitPrompt`, which decides pin → recent location → browser.

### Review backlog

`docs/review/` holds the 2026-11-14 code review: `functionality.md` (routing `R-`, parser `P-`, geocoding `G-`, runner features `F-`, API/platform `A-`), `ui.md` (`U-`) and `graphhopper-migration.md` (`M-`), with priorities in `README.md`. Read the relevant item before working in that area, reference its ID in the commit, and delete the item once it is fixed.

### Tests

Vitest (`vitest.config.mts`, `@/` alias). Unit tests use synthetic geometry from `tests/unit/helpers.ts`; GPX parsing runs under happy-dom. Route tests call `generateWithGraphHopper` directly with fixed parameters (no Anthropic/Mapbox calls).

### MCP server

`mcp/server.mts` exposes the planner to MCP clients over stdio; `.mcp.json` registers it for Claude Code (`claude mcp get runner-route`). It is a thin adapter over the running app (`RUNNER_ROUTE_URL`, default `http://localhost:3000`): `plan_run` calls `/api/parse-prompt?geocode=true` then `/api/generate-route`, the way `submitPrompt` does, and keeps each option in memory as `run-N` for `get_route_details`, `export_gpx` (to `RUNNER_ROUTE_GPX_DIR`, default `~/Downloads`), the `runner-route://routes/{route_id}.gpx` resource and follow-ups (`follow_up_of`). The `long-run` prompt shows as `/mcp__runner-route__long-run`. Nothing in the server may write to stdout (it carries the protocol); log with `console.error`. It imports only `src/lib` files whose own imports are type-only (`gpx.ts`, `route-facts.ts`), because plain `node --experimental-strip-types` can't resolve the `@/` alias. Restarting it forgets planned routes.
