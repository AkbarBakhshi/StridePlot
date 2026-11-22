import { describe, expect, it } from 'vitest'
import {
  howToAllowLocation,
  isFreshLocation,
  locateErrorMessage,
  locationBlockedChatMessage,
  locationBlockedMessage,
  LOCATION_FRESH_MS,
  type Device,
} from '@/lib/location'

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

const device = (userAgent: string, maxTouchPoints = 0, secure = true): Device => ({ userAgent, maxTouchPoints, secure })
const IPHONE_SAFARI = device(
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1',
  5
)
const IPHONE_CHROME = device(
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0.7204.119 Mobile/15E148 Safari/604.1',
  5
)
const IPAD = device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15', 5)
const ANDROID = device('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36', 5)
const MAC = device('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36')

describe('howToAllowLocation', () => {
  it('sends iPhone Safari to Location Services and Website Settings', () => {
    const help = howToAllowLocation(IPHONE_SAFARI)
    expect(help).toContain('On your iPhone')
    expect(help).toContain('Safari Websites')
    expect(help).toContain('Website Settings')
  })

  it('names the browser for other iPhone browsers', () => {
    expect(howToAllowLocation(IPHONE_CHROME)).toContain('set Chrome to')
  })

  it('knows an iPad asking for the desktop page', () => {
    expect(howToAllowLocation(IPAD)).toContain('On your iPad')
  })

  it('points Android and computers at the address bar', () => {
    expect(howToAllowLocation(ANDROID)).toContain('Permissions › Location')
    expect(howToAllowLocation(MAC)).toContain('left of the address bar')
  })
})

describe('location messages', () => {
  it('say the same thing about allowing location in the map and the chat', () => {
    const help = howToAllowLocation(IPHONE_SAFARI)
    expect(locationBlockedMessage(IPHONE_SAFARI)).toContain(help)
    expect(locationBlockedChatMessage(IPHONE_SAFARI)).toContain(help)
    expect(locationBlockedChatMessage(IPHONE_SAFARI)).toContain('say where to start')
  })

  it('say https is needed on an insecure address instead', () => {
    const lan = device(IPHONE_SAFARI.userAgent, 5, false)
    expect(locationBlockedMessage(lan)).toMatch(/https/)
    expect(locationBlockedChatMessage(lan)).toMatch(/https/)
  })

  it('pick the message for the browser error', () => {
    expect(locateErrorMessage(1, MAC)).toBe(locationBlockedMessage(MAC))
    expect(locateErrorMessage(3, MAC)).toMatch(/location services/)
    expect(locateErrorMessage('unsupported', MAC)).toMatch(/can't share/)
  })
})
