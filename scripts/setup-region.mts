/**
 * Switch the app to another OSM region (or several, merged).
 *
 *   npm run setup-region -- north-america/us/ohio
 *   npm run setup-region -- north-america/us/indiana north-america/us/illinois   # needs osmium
 *
 * Downloads the Geofabrik extract(s) into valhalla/custom_files/, records the region in .env
 * (read by docker compose, Next.js and the extraction script), and rebuilds data/. Routing
 * graphs aren't touched; the commands to rebuild them are printed at the end.
 */
import { spawnSync } from 'node:child_process'
import { createWriteStream, existsSync } from 'node:fs'
import { readFile, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

const GEOFABRIK = 'https://download.geofabrik.de'
const OSM_DIR = 'valhalla/custom_files'

const regions = process.argv.slice(2).filter((arg) => !arg.startsWith('-'))
if (regions.length === 0) {
  console.error('Usage: npm run setup-region -- <geofabrik path> [more paths]\n  e.g. north-america/us/ohio, europe/netherlands')
  process.exit(1)
}

const urlFor = (region: string) =>
  region.startsWith('http') ? region : `${GEOFABRIK}/${region.replace(/^\/|-latest\.osm\.pbf$/g, '')}-latest.osm.pbf`
const labelFor = (region: string) =>
  path
    .basename(region)
    .replace(/-latest\.osm\.pbf$/, '')
    .split(/[-_]/)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')

if (regions.length > 1 && spawnSync('osmium', ['--version']).status !== 0) {
  console.error('Merging regions needs osmium (brew install osmium-tool). Or pass a single larger region.')
  process.exit(1)
}

const files: string[] = []
for (const region of regions) {
  const url = urlFor(region)
  const file = path.join(OSM_DIR, path.basename(url))
  files.push(file)
  if (existsSync(file)) {
    console.log(`Using existing ${file}`)
    continue
  }
  console.log(`Downloading ${url}…`)
  const res = await fetch(url)
  if (!res.ok || !res.body) {
    console.error(`Download failed (${res.status}). Check the path on ${GEOFABRIK}.`)
    process.exit(1)
  }
  await pipeline(Readable.fromWeb(res.body as never), createWriteStream(`${file}.part`))
  await rename(`${file}.part`, file)
}

let osmFile = files[0]
if (files.length > 1) {
  osmFile = path.join(OSM_DIR, `${regions.map((r) => path.basename(r)).join('+')}.osm.pbf`)
  console.log(`Merging into ${osmFile}…`)
  const merged = spawnSync('osmium', ['merge', ...files, '-o', osmFile, '--overwrite'], { stdio: 'inherit' })
  if (merged.status !== 0) process.exit(1)
}

const settings: Record<string, string> = {
  OSM_FILE: `./${osmFile}`,
  // Valhalla downloads by URL; for merged regions it reads the file from custom_files instead.
  OSM_REGION_URL: files.length === 1 ? urlFor(regions[0]) : '',
  COVERAGE_LABEL: regions.map(labelFor).join(' and '),
}
const envPath = '.env'
const lines = existsSync(envPath) ? (await readFile(envPath, 'utf8')).split('\n') : []
for (const [key, value] of Object.entries(settings)) {
  const line = `${key}=${value}`
  const index = lines.findIndex((l) => l.startsWith(`${key}=`))
  if (index >= 0) lines[index] = line
  else lines.splice(lines.length && lines[lines.length - 1] === '' ? lines.length - 1 : lines.length, 0, line)
}
await writeFile(envPath, `${lines.join('\n').replace(/\n*$/, '')}\n`)
console.log(`Updated ${envPath}: ${Object.keys(settings).join(', ')}`)

console.log('Extracting water, restrooms, shade and named roads…')
const extracted = spawnSync('npm', ['run', 'extract-osm-data'], {
  stdio: 'inherit',
  env: { ...process.env, OSM_FILE: osmFile },
})
if (extracted.status !== 0) process.exit(1)

console.log(`
Region set to ${settings.COVERAGE_LABEL}. To rebuild the routing graphs (this deletes the old ones):

  docker compose stop graphhopper && rm -rf graphhopper/data/graph-cache && docker compose up -d graphhopper
  # Valhalla (comparison engine only): set force_rebuild=True in docker-compose.yml once, then
  docker compose up -d valhalla

Then restart the dev server so it picks up COVERAGE_LABEL. To open the map over the new region,
set NEXT_PUBLIC_DEFAULT_CENTER="<lng>,<lat>" in .env.local.`)
