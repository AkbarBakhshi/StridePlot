import { describe, expect, it } from 'vitest'
import { isFreshLocation, LOCATION_BLOCKED, LOCATION_BLOCKED_CHAT, LOCATION_FRESH_MS, locateErrorMessage } from '@/lib/location'

describe('isFreshLocation', () => {
  const at = 1_000_000
  const location = { lat: 39.95, lng: -86.26, name: null, at }

  it('reuses a location found within the window', () => {
    expect(isFreshLocation(location, at + LOCATION_FRESH_MS - 1)).toBe(true)
  })

  it('asks again once it is old, or when there is none', () => {
    expect(isFreshLocation(location, at + LOCATION_FRESH_MS)).toBe(false)
    expect(isFreshLocation(null, at)).toBe(false)
  })
})

describe('location messages', () => {
  it('say the same thing about allowing location in the map and the chat', () => {
    const howTo = "Allow it in your browser's site settings"
    expect(LOCATION_BLOCKED).toContain(howTo)
    expect(LOCATION_BLOCKED_CHAT).toContain(howTo)
    expect(LOCATION_BLOCKED_CHAT).toContain('say where to start')
  })

  it('picks the message for the browser error', () => {
    expect(locateErrorMessage(1)).toBe(LOCATION_BLOCKED)
    expect(locateErrorMessage(3)).toMatch(/location services/)
    expect(locateErrorMessage('unsupported')).toMatch(/can't share/)
  })
})
