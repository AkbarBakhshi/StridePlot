/** Easy pace used when the runner hasn't given one: 9 km/h, about 10:44 per mile. */
export const DEFAULT_PACE_MIN_PER_MILE = 10.73
const SLOWEST = 20
const FASTEST = 4

/** A usable pace in minutes per mile, or null for anything implausible. */
export function validPace(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= FASTEST && value <= SLOWEST ? value : null
}

/** "9:30" for 9.5 minutes per mile. */
export function formatPace(minutesPerMile: number): string {
  const whole = Math.floor(minutesPerMile)
  const seconds = Math.round((minutesPerMile - whole) * 60)
  return seconds === 60 ? `${whole + 1}:00` : `${whole}:${String(seconds).padStart(2, '0')}`
}

/** Miles covered in `minutes` at a pace, to the nearest tenth. */
export function milesInMinutes(minutes: number, minutesPerMile: number): number {
  return Math.round((minutes / minutesPerMile) * 10) / 10
}

export function formatDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  const rest = Math.round(minutes % 60)
  return hours > 0 ? `${hours}h ${rest}m` : `${rest}m`
}
