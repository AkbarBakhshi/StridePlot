import { describe, expect, it } from 'vitest'
import {
  countyRoad,
  nameRefersTo,
  roadFullName,
  roadNameCore,
  roadNamesMatch,
  routeNumber,
  sameRoad,
} from '@/lib/road-names'

describe('road names', () => {
  it('matches user phrasing to OSM names', () => {
    expect(roadNameCore('North Range Line Road')).toBe(roadNameCore('Rangeline Rd'))
    expect(roadNamesMatch('East 116th Street', '116th St')).toBe(true)
    expect(roadNamesMatch('Main Street', '116th St')).toBe(false)
    expect(roadNamesMatch('Unnamed', 'Unnamed')).toBe(false)
  })

  it('matches route numbers without matching ordinal streets', () => {
    expect(routeNumber('US-31')).toBe('31')
    expect(routeNumber('State Road 37')).toBe('37')
    expect(routeNumber('Main Street')).toBeNull()
    expect(roadNamesMatch('SR 37', 'State Road 37')).toBe(true)
    expect(roadNamesMatch('West 31st Street', 'US 31')).toBe(false)
  })

  it('keeps road types apart in full names but ignores direction and abbreviations', () => {
    expect(roadFullName('E 116th St')).toBe(roadFullName('East 116th Street'))
    expect(roadFullName('Keystone Parkway')).not.toBe(roadFullName('Keystone Way'))
    expect(roadFullName('White River')).toBe('white river')
  })

  it('accepts a shorter form of a name, but only as whole words', () => {
    expect(nameRefersTo('Monon Trail', 'Monon')).toBe(true)
    expect(nameRefersTo('East Main Street', 'Main')).toBe(true)
    expect(nameRefersTo('East 6th Street', '6th Street')).toBe(true)
    expect(nameRefersTo('East 116th Street', '6th Street')).toBe(false)
    expect(nameRefersTo('East 116th Street', '16th Street')).toBe(false)
    expect(nameRefersTo('Germain Street', 'Main')).toBe(false)
    expect(nameRefersTo('Unnamed', 'Main')).toBe(false)
  })

  it('matches county roads however they are written', () => {
    for (const written of ['CR250', 'CR 250', 'C.R. 250', 'Co Rd 250', 'County Road 250']) {
      expect(sameRoad(written, 'County Road 250'), written).toBe(true)
      expect(roadNamesMatch('County Road 250 North', written), written).toBe(true)
      expect(roadNamesMatch('East 250 South', written), written).toBe(true)
      expect(roadNamesMatch('S 250 E', written), written).toBe(true)
      expect(roadNamesMatch('County Road East 250 North', written), written).toBe(true)
      expect(roadNamesMatch('West 250th Street', written), written).toBe(false)
      expect(roadNamesMatch('County Road 2500 North', written), written).toBe(false)
    }
    expect(countyRoad('South 950 East')).toEqual({ number: '950', direction: 'east' })
    expect(countyRoad('East 116th Street')).toBeNull()
    expect(countyRoad('US 31')).toBeNull()
  })

  it('uses the grid direction of a county road when both names give one', () => {
    expect(sameRoad('CR 250 N', 'County Road 250 North')).toBe(true)
    expect(sameRoad('250 North', 'West 250 North')).toBe(true)
    expect(sameRoad('CR 250 N', 'East 250 South')).toBe(false)
    expect(sameRoad('950 East', 'South 950 East')).toBe(true)
  })

  it('matches abbreviated and spelled-out directions, and keeps opposite sides apart', () => {
    expect(sameRoad('East Michigan', 'E Michigan')).toBe(true)
    expect(sameRoad('E Michigan St', 'East Michigan Street')).toBe(true)
    expect(roadNamesMatch('East Michigan Street', 'E Michigan')).toBe(true)
    expect(roadNamesMatch('East Michigan Street', 'Michigan')).toBe(true)
    expect(nameRefersTo('East Michigan Street', 'E Michigan')).toBe(true)
    expect(sameRoad('West Michigan Street', 'E Michigan')).toBe(false)
    expect(nameRefersTo('West Michigan Street', 'East Michigan')).toBe(false)
    expect(sameRoad('North Street', 'West Street')).toBe(false)
  })
})
