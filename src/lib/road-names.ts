const DIRECTIONAL_PREFIX = /^(north|south|east|west|n|s|e|w)\s+/
const TYPE_SUFFIX =
  /\s+(road|rd|street|st|avenue|ave|drive|dr|boulevard|blvd|lane|ln|parkway|pkwy|pike|way|court|ct|place|pl|circle|cir|terrace|ter|highway|hwy)$/
const ROUTE_NUMBER =
  /^(?:us|u s|sr|state road|state route|in|indiana|i|interstate|highway|hwy|route|county road|cr)\s*(\d+[a-z]?)$/

function normalize(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^\w\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Reduce a road name to a comparable core so user phrasing matches OSM naming:
 * "Range Line Road", "N Rangeline Rd" and "North Range Line Road" all become "rangeline".
 */
export function roadNameCore(name: string): string {
  return normalize(name)
    .replace(DIRECTIONAL_PREFIX, '')
    .replace(TYPE_SUFFIX, '')
    .replace(/\s+/g, '')
}

const TYPE_ABBREVIATIONS: Record<string, string> = {
  rd: 'road',
  st: 'street',
  ave: 'avenue',
  dr: 'drive',
  blvd: 'boulevard',
  ln: 'lane',
  pkwy: 'parkway',
  ct: 'court',
  pl: 'place',
  cir: 'circle',
  ter: 'terrace',
  hwy: 'highway',
}

/**
 * Full road name without direction, with the type spelled out: "E 116th St" and
 * "East 116th Street" both become "116th street", but "Keystone Way" stays distinct
 * from "Keystone Parkway" (which `roadNameCore` treats as the same).
 */
export function roadFullName(name: string): string {
  return normalize(name)
    .replace(DIRECTIONAL_PREFIX, '')
    .replace(/\s(\w+)$/, (match, type: string) => ` ${TYPE_ABBREVIATIONS[type] ?? type}`)
}

/** Route number for names like "US 31", "SR-37", "Highway 32"; null for ordinary street names. */
export function routeNumber(name: string): string | null {
  return normalize(name).match(ROUTE_NUMBER)?.[1] ?? null
}

const DIRECTION_WORDS: Record<string, string> = {
  n: 'north',
  s: 'south',
  e: 'east',
  w: 'west',
  north: 'north',
  south: 'south',
  east: 'east',
  west: 'west',
}
const DIRECTION = '(?:north|south|east|west|n|s|e|w)'
/**
 * Grid-numbered county roads, however they are written: "CR250", "County Road 250",
 * "Co Rd 500 East", "South 950 East", "S 250 E", "County Road East 250 North", "550 South".
 */
const COUNTY_ROAD = new RegExp(
  `^(?:${DIRECTION}\\s+)?(?:(?:county road|county rd|co rd|c r|cr)\\s*)?(?:${DIRECTION}\\s+)?(\\d+)\\s*(${DIRECTION})?$`
)

export interface CountyRoad {
  number: string
  /** The grid direction after the number ("250 North"); null when the name doesn't give one. */
  direction: string | null
}

export function countyRoad(name: string): CountyRoad | null {
  const match = normalize(name).match(COUNTY_ROAD)
  return match ? { number: match[1], direction: match[2] ? DIRECTION_WORDS[match[2]] : null } : null
}

function countyRoadsMatch(a: CountyRoad, b: CountyRoad): boolean {
  return a.number === b.number && (!a.direction || !b.direction || a.direction === b.direction)
}

/** The direction a street name starts with, spelled out: "E Michigan St" → "east". */
export function roadDirection(name: string): string | null {
  const match = normalize(name).match(/^(north|south|east|west|n|s|e|w)\s+\S/)
  return match ? DIRECTION_WORDS[match[1]] : null
}

/**
 * Whether two names are the same road, whichever way each is written: "CR250" and
 * "County Road 250", "E Michigan" and "East Michigan Street", "116th St" and "East 116th Street".
 * A direction only separates names when both give one: "East Michigan" is not "West Michigan".
 */
export function sameRoad(a: string, b: string): boolean {
  const countyA = countyRoad(a)
  const countyB = countyRoad(b)
  if (countyA && countyB) return countyRoadsMatch(countyA, countyB)

  const numberA = routeNumber(a)
  const numberB = routeNumber(b)
  if (numberA || numberB) return numberA === numberB

  const core = roadNameCore(a)
  if (core.length === 0 || core !== roadNameCore(b)) return false
  const directionA = roadDirection(a)
  const directionB = roadDirection(b)
  return !directionA || !directionB || directionA === directionB
}

/** Whether a road name on the route refers to the same road the user named. */
export function roadNamesMatch(routeName: string, userName: string): boolean {
  if (!routeName || routeName === 'Unnamed') return false
  if (sameRoad(routeName, userName)) return true
  // A route number can sit inside a longer name: "US 31" in "US 31 North".
  const number = routeNumber(userName)
  return number != null && new RegExp(`(^|[^0-9])${number}([^0-9a-z]|$)`, 'i').test(routeName)
}

/**
 * Whether a name on the route refers to what the user named, including a shorter form:
 * "Monon" for "Monon Trail", "Main" for "Main Street". Whole words only, so "6th Street"
 * is not found inside "East 116th Street".
 */
export function nameRefersTo(routeName: string, userName: string): boolean {
  if (roadNamesMatch(routeName, userName)) return true
  if (!routeName || routeName === 'Unnamed' || routeNumber(userName)) return false
  const wanted = normalize(userName)
  return wanted.length > 0 && ` ${normalize(routeName)} `.includes(` ${wanted} `)
}
