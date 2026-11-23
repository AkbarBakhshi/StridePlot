import { describe, expect, it } from 'vitest'
import {
  howToAllowLocation,
  isFreshLocation,
  locateErrorMessage,
  locationBlockedChatMessage,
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
    expect(help).toContain('aA')
    expect(help).toContain('Safari Websites')
    expect(help).toContain('Website Settings')
  })

  it('names the browser for other iPhone browsers', () => {
    expect(howToAllowLocation(IPHONE_CHROME)).toContain('Location Services › Chrome')
  })

  it('knows an iPad asking for the desktop page', () => {
    expect(howToAllowLocation(IPAD)).toContain('Safari Websites')
  })

  it('points Android and computers at the address bar', () => {
    expect(howToAllowLocation(ANDROID)).toContain('Permissions › Location')
    expect(howToAllowLocation(MAC)).toContain('left of the address bar')
  })
})

describe('location messages', () => {
  it('keep the blocked message to one line, with the steps behind a link', () => {
    const notice = locateErrorMessage(1, IPHONE_SAFARI)
    expect(notice.text).toBe('Location is off for this site.')
    expect(notice.help).toBe(howToAllowLocation(IPHONE_SAFARI))
  })

  it('say https is needed on an insecure address instead', () => {
    expect(locateErrorMessage(1, device(IPHONE_SAFARI.userAgent, 5, false))).toEqual({ text: 'Location only works on the https address.' })
  })

  it('have no steps for errors the runner can only retry', () => {
    expect(locateErrorMessage(3, MAC).help).toBeUndefined()
    expect(locateErrorMessage('unsupported', MAC).text).toMatch(/can't share/)
  })

  it('send the chat to a place instead', () => {
    expect(locationBlockedChatMessage()).toMatch(/tell me where to start/)
  })
})
