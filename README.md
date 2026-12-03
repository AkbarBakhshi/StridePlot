# StridePlot

Describe a run in plain English ("6 miles on trails with a restroom, nothing on 116th Street") and get running routes on real streets and paths, drawn on a map.

**Live:** [strideplot.com](https://strideplot.com) (the routing graph covers Indiana)

![A 5.8-mile loop in Zionsville, Indiana, colored by surface, beside the route card and prompt box](src/app/opengraph-image.jpg)

![Demo: a 5 mile loop from central Carmel, then follow-up changes to it](docs/images/demo.gif)

## How it works

```mermaid
flowchart LR
    U["Runner's request"] --> P["/api/parse-prompt<br/>Claude Haiku, strict tool use"]
    P -->|"typed ParsedRouteRequest"| G["Geocoding<br/>Mapbox + local OSM index"]
    G --> R["/api/generate-route<br/>orchestrator"]
    R <-->|"up to 160 calls,<br/>per-request custom model"| GH["GraphHopper<br/>(self-hosted, OSM)"]
    R -->|"scored options"| M["MapLibre map"]
```

- **The model only parses.** Claude Haiku turns the request into a typed `ParsedRouteRequest` through strict tool use (`src/lib/parser/`): distance, surfaces, places and roads to include or avoid, water and restroom needs, time of day. It never builds a route: roads and places it names are matched against OSM and Mapbox data (a name with no match is ignored, and the reply says so), and every route's length comes from GraphHopper. The only distance the model gives is the one the runner asked for.
- **GraphHopper makes every routing decision.** The orchestrator (`src/lib/orchestrator/graphhopper-route.ts`) turns the parsed request into a GraphHopper custom model and generates loop candidates. It then checks each against the request: distance, doubling back, detours, the stops asked for, avoided roads. It ranks them and returns up to five distinct options. Route text is written from the route that was built, not from the model's reading of the request.
- **Runner data comes from OpenStreetMap.** `npm run extract-osm-data` builds `data/` from the region's OSM extract: drinking water and restrooms, tree cover, lit streets, named roads and trails, and map coverage. Follow-ups ("make it longer", "avoid that road") send the previous request and a summary of the route back to the parser.
- **MCP server.** `mcp/server.mts` exposes the planner to MCP clients with `plan_run`, `get_route_details` and `export_gpx`. It's a thin adapter over the app's own API. `.mcp.json` registers it for Claude Code in this repo, where it calls the local dev server. To use it elsewhere against the live site, clone this repo, run `npm install`, then: `claude mcp add -e RUNNER_ROUTE_URL=https://strideplot.com runner-route -- node --experimental-strip-types /path/to/StridePlot/mcp/server.mts`.
- **Hosting is about $8 a month.** The app runs on Vercel (Hobby). GraphHopper runs in Docker on an 8 GB VPS behind Caddy, reachable only with a shared key. Rate limits and share links use Upstash Redis (free tier). See [docs/deploy.md](docs/deploy.md).
- **Limits.** Every API route has per-IP limits (for the parser, 20 an hour and 50 a day) and a request-size cap. The parser and route generator also have a daily cap for everyone (`src/lib/api-guard.ts`), backed by a spend limit in the Anthropic console.
- **Tests.** About 180 Vitest unit tests use synthetic geometry and need no services. Route-quality regression tests (`tests/routes/`) run fixed requests against a local GraphHopper and check distance, stops, detours, avoided roads and the engine-call budget. CI runs lint and the unit tests.

## Running locally

Needs Node 22 and Docker (GraphHopper uses about 3 GB of memory).

```bash
npm install
cp .env.example .env.local    # fill in ANTHROPIC_API_KEY and the two Mapbox tokens
```

Download Indiana's OSM extract to where `docker-compose.yml` expects it, and start GraphHopper. The first start imports the graph, which takes 5–15 minutes:

```bash
mkdir -p valhalla/custom_files
curl -L -o valhalla/custom_files/indiana-latest.osm.pbf https://download.geofabrik.de/north-america/us/indiana-latest.osm.pbf
docker compose up -d graphhopper
```

The OSM-derived files in `data/` are committed for Indiana. Run `npm run extract-osm-data` only to refresh them, and `npm run setup-region -- north-america/us/ohio` (any Geofabrik path) to switch regions; it downloads the extract, updates `.env` and rebuilds `data/`. Valhalla (`docker compose up -d valhalla`) is optional and only used for engine comparisons.

```bash
npm run dev            # http://localhost:3000
npm test               # unit tests
npm run test:routes    # route-quality tests (skipped when GraphHopper isn't running)
```

All environment variables are listed in [.env.example](.env.example) and described in [CLAUDE.md](CLAUDE.md), which also documents the architecture. `docs/review/` is the code-review backlog the project works from.

## Credits

- Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), available under the [Open Database License (ODbL)](https://opendatacommons.org/licenses/odbl/). The files in `data/` are derived from it and are under the ODbL too.
- Routing by [GraphHopper](https://github.com/graphhopper/graphhopper) (Apache License 2.0), in the [israelhikingmap/graphhopper](https://hub.docker.com/r/israelhikingmap/graphhopper) Docker image.
- Basemap styles and tiles from [OpenFreeMap](https://openfreemap.org) (Liberty and Dark), drawn with [MapLibre GL JS](https://maplibre.org).
- Place search and reverse geocoding by [Mapbox](https://www.mapbox.com).
- Weather from [Open-Meteo](https://open-meteo.com).

## License

The code is under the [MIT License](LICENSE). The OSM-derived files in `data/` are under the [ODbL](https://opendatacommons.org/licenses/odbl/).
