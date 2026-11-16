export interface RunWeather {
  /** Local time of the forecast hour, e.g. "2026-11-14T07:00". */
  time: string
  temperature_f: number
  feels_like_f: number
  wind_mph: number
  gust_mph: number
  /** Direction the wind blows FROM, degrees clockwise from north. */
  wind_from_deg: number
  precipitation_chance: number
  /** Days from today the forecast hour falls on. */
  day_offset: number
  /** The forecast hour is before sunrise or after sunset. */
  dark: boolean
  /** Local times on the day of the run, e.g. "2026-11-14T07:26". */
  sunrise: string | null
  sunset: string | null
}

export interface RunTime {
  /** Days from today; null for the next time the hour comes round. */
  day_offset?: number | null
  /** Hour of day, 0–23; overrides the time-of-day word. */
  hour?: number | null
}

type TimeOfDay = 'morning' | 'afternoon' | 'evening' | 'night'

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
const HOURLY = 'temperature_2m,apparent_temperature,precipitation_probability,wind_speed_10m,wind_direction_10m,wind_gusts_10m'
const REQUEST_TIMEOUT_MS = 5000
const CACHE_TTL_MS = 1000 * 60 * 30
const MAX_CACHE_ENTRIES = 200
const RUN_HOUR: Record<TimeOfDay, number> = { morning: 7, afternoon: 15, evening: 18, night: 21 }

export interface Forecast {
  current: { time: string }
  hourly: {
    time: string[]
    temperature_2m: number[]
    apparent_temperature: number[]
    precipitation_probability: number[]
    wind_speed_10m: number[]
    wind_direction_10m: number[]
    wind_gusts_10m: number[]
  }
  daily?: { time: string[]; sunrise: string[]; sunset: string[] }
}

const cache = new Map<string, { expiresAt: number; value: Forecast }>()

/**
 * Forecast for the hour of the run: the next occurrence of `timeOfDay` (local to the
 * start), or the coming hour when no time was given. Null if the forecast is unavailable.
 */
export async function getRunWeather(
  location: { lat: number; lng: number },
  timeOfDay?: string | null,
  when: RunTime = {}
): Promise<RunWeather | null> {
  const forecast = await fetchForecast(location)
  if (!forecast) return null
  return pickRunHour(forecast, timeOfDay, when)
}

function addDays(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/** The forecast hour a run falls on: the day and hour given, else the next time that hour comes round, else now. */
export function pickRunHour(forecast: Forecast, timeOfDay?: string | null, when: RunTime = {}): RunWeather | null {
  const { hourly } = forecast
  const nowHour = forecast.current.time.slice(0, 13)
  const today = nowHour.slice(0, 10)
  const validHour = typeof when.hour === 'number' && when.hour >= 0 && when.hour <= 23 ? Math.floor(when.hour) : null
  const runHour = validHour ?? (timeOfDay && timeOfDay in RUN_HOUR ? RUN_HOUR[timeOfDay as TimeOfDay] : null)
  const dayOffset = typeof when.day_offset === 'number' && when.day_offset >= 0 ? Math.floor(when.day_offset) : null

  let index = -1
  if (dayOffset != null) {
    const target = `${addDays(today, dayOffset)}T${String(runHour ?? 7).padStart(2, '0')}`
    // A time already gone today falls through to its next occurrence.
    if (target >= nowHour) index = hourly.time.findIndex((time) => time.slice(0, 13) === target)
  }
  if (index < 0) {
    index = hourly.time.findIndex((time) =>
      runHour == null ? time.slice(0, 13) >= nowHour : time.slice(0, 13) >= nowHour && Number(time.slice(11, 13)) === runHour
    )
  }
  if (index < 0) return null

  const time = hourly.time[index]
  const date = time.slice(0, 10)
  const day = forecast.daily?.time.indexOf(date) ?? -1
  const sunrise = day >= 0 ? forecast.daily!.sunrise[day] : null
  const sunset = day >= 0 ? forecast.daily!.sunset[day] : null
  return {
    day_offset: Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000),
    dark: sunrise != null && sunset != null && (time < sunrise || time >= sunset),
    sunrise,
    sunset,
    time: hourly.time[index],
    temperature_f: Math.round(hourly.temperature_2m[index]),
    feels_like_f: Math.round(hourly.apparent_temperature[index]),
    wind_mph: Math.round(hourly.wind_speed_10m[index]),
    gust_mph: Math.round(hourly.wind_gusts_10m[index]),
    wind_from_deg: hourly.wind_direction_10m[index],
    precipitation_chance: hourly.precipitation_probability[index] ?? 0,
  }
}

async function fetchForecast(location: { lat: number; lng: number }): Promise<Forecast | null> {
  const lat = location.lat.toFixed(2)
  const lng = location.lng.toFixed(2)
  const cacheKey = `${lat},${lng}`
  const cached = cache.get(cacheKey)
  if (cached && cached.expiresAt > Date.now()) return cached.value

  const params = new URLSearchParams({
    latitude: lat,
    longitude: lng,
    hourly: HOURLY,
    current: 'temperature_2m',
    temperature_unit: 'fahrenheit',
    wind_speed_unit: 'mph',
    timezone: 'auto',
    daily: 'sunrise,sunset',
    forecast_days: '7',
  })
  try {
    const res = await fetch(`${FORECAST_URL}?${params}`, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) })
    if (!res.ok) {
      console.error(`[weather] ${res.status}`)
      return null
    }
    const value = (await res.json()) as Forecast
    if (cache.size >= MAX_CACHE_ENTRIES) cache.delete(cache.keys().next().value as string)
    cache.set(cacheKey, { expiresAt: Date.now() + CACHE_TTL_MS, value })
    return value
  } catch (error) {
    console.error('[weather] forecast request failed', error)
    return null
  }
}

const COMPASS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW']

export function compassPoint(degrees: number): string {
  return COMPASS[Math.round((((degrees % 360) + 360) % 360) / 45) % 8]
}

/**
 * How much of the headwind comes in the first half: +1 when the runner faces the wind
 * the whole way out and has it at their back the whole way home, -1 for the reverse.
 */
export function headwindBalance(coordinates: [number, number][], windFromDeg: number): number {
  const toRad = Math.PI / 180
  const legs: Array<{ length: number; headwind: number }> = []
  let total = 0
  for (let i = 1; i < coordinates.length; i++) {
    const [lat1, lng1] = coordinates[i - 1]
    const [lat2, lng2] = coordinates[i]
    const dy = lat2 - lat1
    const dx = (lng2 - lng1) * Math.cos(lat1 * toRad)
    const length = Math.hypot(dx, dy)
    if (length === 0) continue
    const heading = Math.atan2(dx, dy) / toRad
    legs.push({ length, headwind: Math.cos((heading - windFromDeg) * toRad) })
    total += length
  }
  if (total === 0) return 0

  let travelled = 0
  let firstHalf = 0
  let secondHalf = 0
  for (const leg of legs) {
    if (travelled + leg.length / 2 < total / 2) firstHalf += leg.headwind * leg.length
    else secondHalf += leg.headwind * leg.length
    travelled += leg.length
  }
  return (firstHalf - secondHalf) / total
}
