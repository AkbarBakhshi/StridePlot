# Dropping Valhalla

What removing the Valhalla path involves, as of 2026-11-14. See [README.md](README.md) for the legend. GraphHopper is already the default; these are the loose ends.

## Do before deleting anything

M-01 is done: the distance helpers now live in `src/lib/distance-plan.ts`, and the Valhalla orchestrators import from it.

### M-02 Port or consciously drop what only Valhalla does [code]
- **Lit streets.** Ported: GraphHopper 11 has no `lit` encoded value, so `data/lit-grid.json` (from `extract-osm-data`) supplies preferred areas and the lit share (`src/lib/lighting.ts`). Valhalla's `use_lit` in `costing-profiles.ts` can go with the rest.
- **Spur cleanup.** `spur-cleanup.ts` trims dead-end spurs from Valhalla routes. GraphHopper now has its own: detours are re-routed away and spurs on round trips are cut (`scoring/detours.ts`, `routing/cut-route.ts`). Planned-waypoint loops are not covered yet (R-23).

### M-03 The OSM extract currently arrives via Valhalla [code]
The default `OSM_FILE` is `valhalla/custom_files/indiana-latest.osm.pbf`, and `docker-compose.yml:34` notes that GraphHopper "reuses the extract Valhalla already downloaded". Without the Valhalla container a fresh checkout has no extract for the default region. Make `npm run setup-region` the one way to fetch it, and move the file out of `valhalla/`.

### M-04 Replace the comparison harness [code]
`scripts/compare-engines.mts` uses Valhalla's `trace_attributes` as a neutral judge. It goes with Valhalla. `tests/routes/route-quality.test.ts` is the GraphHopper-only replacement; extend it as routing findings are fixed.

## Then remove

### M-05 Files [code]
- `src/lib/orchestrator/generate-loop.ts`, `generate-out-and-back.ts`, `waypoint-generator.ts`, `distance-adjuster.ts`
- `src/lib/routing/valhalla-client.ts`, `costing-profiles.ts`, `decode-polyline.ts`, `spur-cleanup.ts`, `types.ts`
- `src/lib/scoring/elevation.ts`
- `src/app/api/route/route.ts`
- `scripts/compare-engines.mts` and the `compare-engines` npm script
- The `valhalla` service in `docker-compose.yml`

[check] each with a search for imports before deleting; `geo-utils.ts` and `seeded-rng.ts` are shared and stay.

### M-06 Switches and types [code]
- `RoutingEngine`, the `engine` request field, `LoopConfig`, `LoopAttemptDebug` and `RouteDebugInfo.loop_attempts` in `types.ts`
- The engine branch in `generate-route/route.ts:30-46`
- `ROUTING_ENGINE`, `VALHALLA_URL`, `OSM_REGION_URL`
- The Valhalla sections of CLAUDE.md

### M-07 Name-based surface guessing [code]
`surface-classifier.ts` (pattern lists) and `classifySegmentSurface` in `route-to-geojson.ts:14-71` guess a surface from the street name when `surface_type` is absent. GraphHopper always sets it, so both reduce to reading the field.

### M-08 Naming leftovers [code]
- `src/lib/mapbox.ts` holds MapLibre constants and colours.
- The package is `runner-route`; the product, GPX files and page title say "StridePlot"; localStorage keys are `runner-route-*`.
