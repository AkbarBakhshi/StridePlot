import { describe, expect, it } from 'vitest'
import type { StyleSpecification } from 'maplibre-gl'
import { brightenDarkBasemap } from '@/lib/dark-map-style'

function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.slice(1), 16)
    const channel = (c: number) => {
      const s = c / 255
      return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
    }
    const r = channel((n >> 16) & 255)
    const g = channel((n >> 8) & 255)
    const bl = channel(n & 255)
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl
  }
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
  return (hi + 0.05) / (lo + 0.05)
}

function paint(style: StyleSpecification, id: string, key: string): string {
  const layer = style.layers.find((item) => item.id === id) as { paint?: Record<string, string> } | undefined
  const value = layer?.paint?.[key]
  if (typeof value !== 'string') throw new Error(`${id}.${key} missing`)
  return value
}

const fixture = {
  version: 8,
  sources: {},
  layers: [
    { id: 'background', type: 'background', paint: { 'background-color': 'rgb(12,12,12)' } },
    { id: 'building', type: 'fill', paint: { 'fill-color': 'rgb(10,10,10)', 'fill-outline-color': 'rgb(27,27,29)' } },
    { id: 'highway_minor', type: 'line', paint: { 'line-color': '#181818' } },
    { id: 'highway_major_inner', type: 'line', paint: { 'line-color': 'hsl(0,0%,7%)' } },
    {
      id: 'highway_name_other',
      type: 'symbol',
      layout: { 'text-field': '{name}' },
      paint: { 'text-color': 'rgba(80, 78, 78, 1)' },
    },
    {
      id: 'place_city',
      type: 'symbol',
      layout: { 'text-field': '{name}' },
      paint: { 'text-color': 'rgb(101,101,101)' },
    },
  ],
} as StyleSpecification

describe('brightenDarkBasemap', () => {
  const style = brightenDarkBasemap(fixture)
  const land = paint(style, 'background', 'background-color')

  it('uses medium-gray roads, darker buildings, and white labels', () => {
    const building = paint(style, 'building', 'fill-color')
    const minor = paint(style, 'highway_minor', 'line-color')
    const major = paint(style, 'highway_major_inner', 'line-color')
    const place = paint(style, 'place_city', 'text-color')
    const roadName = paint(style, 'highway_name_other', 'text-color')
    expect(place).toBe(roadName)
    expect(contrast(place, land)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(roadName, minor)).toBeGreaterThanOrEqual(4.5)
    expect(contrast(minor, land)).toBeGreaterThan(2)
    expect(contrast(minor, land)).toBeLessThan(6)
    expect(contrast(major, land)).toBeGreaterThan(contrast(minor, land))
    expect(contrast(building, land)).toBeLessThan(contrast(minor, land))
  })
})
