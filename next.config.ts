import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // Files read at runtime from paths the bundler can't follow: the local OSM data
  // (npm run extract-osm-data) for the API routes, and MapLibre's worker for its route.
  outputFileTracingIncludes: {
    '/api/**': ['./data/**/*'],
    '/maplibre-gl-worker': ['./node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs'],
  },
}

export default nextConfig
