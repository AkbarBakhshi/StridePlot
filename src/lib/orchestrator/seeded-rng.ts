import type { GenerateRouteRequest } from '../types'

export function createSeededRandom(seedInput: string | number): () => number {
  let seed = hashString(String(seedInput))

  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t)
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296)
  }
}

export function buildRouteSeed(
  request: Pick<GenerateRouteRequest, 'parsed' | 'start' | 'geocoded_constraints' | 'variation'>,
  routeKind: 'loop' | 'out_and_back' | 'point_to_point'
): string {
  return stableSerialize({
    route_kind: routeKind,
    parsed: normalizeForSeed(request.parsed),
    start: {
      lat: roundNumber(request.start.lat),
      lng: roundNumber(request.start.lng),
    },
    geocoded_constraints: normalizeForSeed(request.geocoded_constraints ?? null),
    variation: request.variation ?? 0,
  })
}

function normalizeForSeed(value: unknown): unknown {
  if (value === null || value === undefined) return value

  if (typeof value === 'number') {
    return Number.isFinite(value) ? roundNumber(value) : value
  }

  if (typeof value === 'string' || typeof value === 'boolean') {
    return value
  }

  if (Array.isArray(value)) {
    return value.map(normalizeForSeed)
  }

  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, nested]) => [key, normalizeForSeed(nested)] as const)

    return Object.fromEntries(entries)
  }

  return String(value)
}

function stableSerialize(value: unknown): string {
  return JSON.stringify(value)
}

function roundNumber(value: number): number {
  return Number(value.toFixed(5))
}

function hashString(input: string): number {
  let hash = 2166136261
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i)
    hash = Math.imul(hash, 16777619)
  }
  return hash >>> 0
}
