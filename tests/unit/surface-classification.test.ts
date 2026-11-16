import { describe, expect, it } from 'vitest'
import { classifyEdges } from '@/lib/routing/graphhopper-client'
import { surfaceLinesFromFeatures } from '@/lib/surface-line'
import { SURFACE_COLORS } from '@/lib/mapbox'

describe('classifyEdges', () => {
  it('colors collector roads as roads, not neighborhood streets', () => {
    expect(classifyEdges(['tertiary'], ['asphalt'], ['missing'], [''])).toEqual(['primary_road'])
    expect(classifyEdges(['secondary'], ['asphalt'], ['missing'], ['Range Line Road'])).toEqual(['primary_road'])
    expect(classifyEdges(['residential'], ['asphalt'], ['missing'], ['Main Street'])).toEqual(['residential'])
  })

  it('keeps an unclassified stretch of a main road the same color as the rest of it', () => {
    const surfaces = classifyEdges(
      ['secondary', 'unclassified', 'residential'],
      ['asphalt', 'asphalt', 'asphalt'],
      ['missing', 'missing', 'missing'],
      ['North Range Line Road', 'North Range Line Road', 'North Range Line Road']
    )
    expect(surfaces).toEqual(['primary_road', 'primary_road', 'residential'])
  })

  it('colors a tagged sidewalk blue and an untagged footway as a path', () => {
    expect(classifyEdges(['footway'], ['concrete'], ['missing'], [''], ['sidewalk'])).toEqual(['sidewalk'])
    expect(classifyEdges(['footway'], ['missing'], ['missing'], [''], ['missing'])).toEqual(['greenway'])
    expect(classifyEdges(['footway'], ['gravel'], ['missing'], [''], ['missing'])).toEqual(['trail'])
    expect(classifyEdges(['footway'], ['asphalt'], ['missing'], ['Monon Trail'], ['sidewalk'])).toEqual(['sidewalk'])
  })

  it('does not paint a crossing a different color from the path it crosses', () => {
    expect(
      classifyEdges(
        ['cycleway', 'footway', 'cycleway'],
        ['asphalt', 'asphalt', 'asphalt'],
        ['missing', 'missing', 'missing'],
        ['Monon Trail', '', 'Monon Trail'],
        ['missing', 'crossing', 'missing']
      )
    ).toEqual(['greenway', 'greenway', 'greenway'])

    expect(
      classifyEdges(
        ['footway', 'footway', 'residential'],
        ['concrete', 'asphalt', 'asphalt'],
        ['missing', 'missing', 'missing'],
        ['', '', 'Main Street'],
        ['sidewalk', 'crossing', 'missing']
      )
    ).toEqual(['sidewalk', 'sidewalk', 'residential'])
  })

  it('colors dirt service roads as trails and paved ones as streets', () => {
    expect(classifyEdges(['service'], ['dirt'], ['missing'], [''])).toEqual(['trail'])
    expect(classifyEdges(['service'], ['asphalt'], ['missing'], [''])).toEqual(['residential'])
    expect(classifyEdges(['footway'], ['paving_stones'], ['missing'], [''], ['alley'])).toEqual(['residential_quiet'])
  })
})

describe('surfaceLinesFromFeatures', () => {
  const line = (surface: string, coordinates: number[][]): GeoJSON.Feature => ({
    type: 'Feature',
    properties: { surface_type: surface },
    geometry: { type: 'LineString', coordinates },
  })

  it('builds a hard color change at the segment boundary', () => {
    const [painted] = surfaceLinesFromFeatures([
      line('sidewalk', [
        [-86.13, 39.97],
        [-86.12, 39.97],
      ]),
      line('trail', [
        [-86.12, 39.97],
        [-86.11, 39.97],
      ]),
    ])
    const stops = painted.gradient.slice(3)
    expect(painted.gradient.slice(0, 3)).toEqual(['interpolate', ['linear'], ['line-progress']])
    expect(stops[0]).toBe(0)
    expect(stops[1]).toBe(SURFACE_COLORS.sidewalk)
    expect(stops[2]).toBeCloseTo(0.5, 2)
    expect(stops[3]).toBe(SURFACE_COLORS.sidewalk)
    expect(stops[5]).toBe(SURFACE_COLORS.trail)
    expect(stops[stops.length - 2]).toBe(1)
    expect(stops[stops.length - 1]).toBe(SURFACE_COLORS.trail)
    for (let i = 2; i < stops.length; i += 2) expect(stops[i] as number).toBeGreaterThan(stops[i - 2] as number)
  })

  it('merges adjacent segments of the same color', () => {
    const [painted] = surfaceLinesFromFeatures([
      line('residential', [
        [-86.13, 39.97],
        [-86.12, 39.97],
      ]),
      line('residential', [
        [-86.12, 39.97],
        [-86.11, 39.97],
      ]),
    ])
    expect(painted.gradient).toEqual([
      'interpolate',
      ['linear'],
      ['line-progress'],
      0,
      SURFACE_COLORS.residential,
      1,
      SURFACE_COLORS.residential,
    ])
  })
})
