import { readFile } from 'node:fs/promises'
import path from 'node:path'

/** MapLibre's worker is an ES module next to the library. Next doesn't emit that file, so serve it here. */
export async function GET() {
  const file = path.join(process.cwd(), 'node_modules/maplibre-gl/dist/maplibre-gl-worker.mjs')
  const body = await readFile(file)
  return new Response(body, {
    headers: {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=31536000, immutable',
    },
  })
}
