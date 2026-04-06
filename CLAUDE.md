# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

@AGENTS.md

## Commands

```bash
npm run dev      # start dev server on localhost:3000
npm run build    # production build
npm run lint     # run ESLint
```

No test suite exists yet.

## Environment Variables

Required in `.env.local`:
- `ANTHROPIC_API_KEY` — used server-side by the NLP parser (`src/lib/parser/parse.ts`)
- `NEXT_PUBLIC_MAPBOX_TOKEN` — used client-side by Mapbox GL (`src/lib/mapbox.ts`)
- `MAPBOX_SECRET_TOKEN` — used server-side by the geocoder (`src/lib/geocoding/mapbox-geocoder.ts`)

## Architecture

Runner Route is an AI-powered running route planner. A user describes a run in natural language; the app parses it, geocodes the constraints, and (eventually) generates a route on a Mapbox map.

### Data flow

1. **User prompt** → `useAppStore.generateRoute()` (`src/lib/store.ts`)
2. **`POST /api/parse-prompt`** → calls Claude Haiku via tool use to extract structured `ParsedRouteRequest` from free-form text, plus a human-readable `interpretation` string
3. **`POST /api/geocode-params`** (or `?geocode=true` on parse-prompt) → resolves place names / road names in the parsed request to lat/lng via Mapbox Geocoding API
4. **Route generation** — not yet implemented; the store currently returns `MOCK_ROUTE` from `src/lib/mock-data.ts` after a fake delay
5. **Map rendering** — `RouteMap` draws segments color-coded by `SurfaceType` using Mapbox GL layers

### Key files

| Path | Purpose |
|------|---------|
| `src/lib/store.ts` | Zustand store — single source of truth for route, chat history, user settings |
| `src/lib/types.ts` | All shared TypeScript types |
| `src/lib/parser/parse.ts` | Anthropic SDK call; forces `extract_route_params` tool use |
| `src/lib/parser/tool-definition.ts` | Tool schema passed to Claude |
| `src/lib/parser/system-prompt.ts` | System prompt for the route parser |
| `src/lib/geocoding/mapbox-geocoder.ts` | Low-level Mapbox Geocoding API wrapper |
| `src/lib/geocoding/geocode-route-params.ts` | Geocodes all places/roads in a `ParsedRouteRequest` |
| `src/lib/mapbox.ts` | Mapbox constants (token, styles, layer IDs, surface colors) |
| `src/lib/mock-data.ts` | `MOCK_ROUTE` used until real routing is implemented |
| `src/components/layout/AppShell.tsx` | Top-level layout: desktop sidebar + map, mobile bottom-sheet |
| `src/components/map/RouteMap.tsx` | Mapbox GL map; `ssr: false` via `next/dynamic` |

### UI stack

- **Tailwind CSS v4** (PostCSS plugin, no `tailwind.config.*`)
- **shadcn/ui** components in `src/components/ui/` — configured via `components.json`
- **next-themes** for dark mode
- **Zustand v5** for global state (no Context/Redux)
- **lucide-react** for icons

### Routing

App Router (`src/app/`). The only page is `/` → `AppShell`. API routes live under `src/app/api/`.

### Map rendering details

`RouteMap` is dynamically imported with `ssr: false` to avoid Mapbox GL SSR issues. Segments are rendered as separate Mapbox GL sources/layers prefixed by constants in `src/lib/mapbox.ts` (`SEGMENT_SOURCE_PREFIX`, `SEGMENT_LAYER_PREFIX`). The default map center is Fishers/Carmel, IN (`DEFAULT_CENTER = [-86.2616, 39.9501]`).
