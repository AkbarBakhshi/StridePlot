import { describe, expect, it } from 'vitest'
import { buildRunCustomModel } from '@/lib/routing/graphhopper-custom-model'

const square: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [[[-86.13, 39.96], [-86.12, 39.96], [-86.12, 39.97], [-86.13, 39.97], [-86.13, 39.96]]],
}

describe('buildRunCustomModel', () => {
  it('only ever lowers priority, as GraphHopper requires', () => {
    const model = buildRunCustomModel({
      surface_preferences: { preferred: ['trail'], avoid: ['primary_road', 'residential'] },
      elevation_preference: 'flat',
      minimize_stops: true,
      avoid_place_areas: [square],
      avoid_road_corridors: [[square]],
      stay_near_corridors: [square],
      prefer_areas: [square],
      familiar_areas: [square],
      discourage_areas: [square],
    })
    for (const statement of model.priority) expect(Number(statement.multiply_by)).toBeLessThanOrEqual(1)
  })

  it('references every area it defines', () => {
    const model = buildRunCustomModel({ prefer_areas: [square, square], familiar_areas: [square] })
    const ids = model.areas!.features.map((f) => f.id)
    expect(ids).toEqual(['pa0', 'pa1', 'fa0'])
    const conditions = model.priority.map((s) => s.if).join(' ')
    for (const id of ids) expect(conditions).toContain(`in_${id}`)
  })

  it('penalises leaving preferred areas and entering familiar ones', () => {
    const model = buildRunCustomModel({ prefer_areas: [square], familiar_areas: [square] })
    expect(model.priority).toContainEqual({ if: '!(in_pa0)', multiply_by: '0.75' })
    expect(model.priority).toContainEqual({ if: 'in_fa0', multiply_by: '0.6' })
  })

  it('discourages tertiary roads when main roads are avoided', () => {
    const model = buildRunCustomModel({ surface_preferences: { avoid: ['primary_road'] } })
    expect(model.priority).toContainEqual({ if: 'road_class == TERTIARY', multiply_by: '0.55' })
  })

  it('discourages traffic lights far more than plain crossings when stops should be minimised', () => {
    const model = buildRunCustomModel({ minimize_stops: true })
    const signal = model.priority.find((s) => s.if === 'crossing == TRAFFIC_SIGNALS')
    const crossing = model.priority.find((s) => s.if?.startsWith('crossing == MARKED'))
    expect(Number(signal!.multiply_by)).toBeLessThan(Number(crossing!.multiply_by))
    expect(buildRunCustomModel({}).areas).toBeUndefined()
  })

  it('penalises roads outside lit areas when lit streets were asked for (R-12)', () => {
    const model = buildRunCustomModel({ lit_areas: [square] })
    expect(model.priority).toContainEqual({ if: '!(in_la0)', multiply_by: '0.6' })
    expect(model.areas?.features.map((f) => f.id)).toEqual(['la0'])
  })
})

