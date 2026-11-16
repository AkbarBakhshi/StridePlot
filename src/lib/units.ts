import { formatPace } from './pace'

/**
 * Display units. Everything is computed and stored in miles and feet; these turn numbers
 * into text in the runner's unit. Used by the server for route text and by the client.
 */
export type DistanceUnit = 'mi' | 'km'

export const KM_PER_MILE = 1.609344
const METERS_PER_FOOT = 0.3048

export function unitOf(value: unknown): DistanceUnit {
  return value === 'km' ? 'km' : 'mi'
}

/** Miles in the runner's unit. */
export function inUnit(miles: number, unit: DistanceUnit): number {
  return unit === 'km' ? miles * KM_PER_MILE : miles
}

/** Miles from a number in the runner's unit. */
export function fromUnit(value: number, unit: DistanceUnit): number {
  return unit === 'km' ? value / KM_PER_MILE : value
}

/** "5.2 mi" / "8.4 km". `trim` drops a trailing ".0", for distances the runner asked for. */
export function formatDistance(miles: number, unit: DistanceUnit = 'mi', options: { digits?: number; trim?: boolean } = {}): string {
  return `${formatNumber(miles, unit, options)} ${unit}`
}

/** The number alone, as in formatDistance. */
export function formatNumber(miles: number, unit: DistanceUnit = 'mi', { digits = 1, trim = false } = {}): string {
  const text = inUnit(miles, unit).toFixed(digits)
  return trim ? text.replace(/\.0+$/, '') : text
}

/** "mile 2.1" / "km 3.4": a point along the route. */
export function formatMarker(miles: number, unit: DistanceUnit = 'mi'): string {
  return `${unit === 'km' ? 'km' : 'mile'} ${formatNumber(miles, unit)}`
}

/** "350 ft" / "107 m". */
export function formatClimb(feet: number, unit: DistanceUnit = 'mi'): string {
  return unit === 'km' ? `${Math.round(feet * METERS_PER_FOOT)} m` : `${Math.round(feet)} ft`
}

export function climbValue(feet: number, unit: DistanceUnit): number {
  return unit === 'km' ? Math.round(feet * METERS_PER_FOOT) : Math.round(feet)
}

/** "9:30/mi" / "5:54/km" for a pace in minutes per mile. */
export function formatPaceIn(minutesPerMile: number, unit: DistanceUnit = 'mi'): string {
  return `${formatPace(unit === 'km' ? minutesPerMile / KM_PER_MILE : minutesPerMile)}/${unit}`
}

/** Minutes per mile from a pace in the runner's unit. */
export function paceFromUnit(minutesPerUnit: number, unit: DistanceUnit): number {
  return unit === 'km' ? minutesPerUnit * KM_PER_MILE : minutesPerUnit
}

export function unitName(unit: DistanceUnit): string {
  return unit === 'km' ? 'km' : 'mile'
}
