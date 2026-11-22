import { describe, expect, it } from 'vitest'
import { deviceFromBrowser, feedbackFormUrl } from '@/lib/feedback'
import { areaName } from '@/lib/api'

const BASE = 'https://docs.google.com/forms/d/e/abc/viewform'
const FIELDS = { device: 'entry.1', request: 'entry.2', area: 'entry.3' }

describe('feedbackFormUrl', () => {
  it('opens the form embedded, with what the app knows filled in', () => {
    const url = new URL(feedbackFormUrl({ device: 'Phone', request: '  5 mile loop & coffee ', area: 'Fishers' }, BASE, FIELDS))
    expect(url.searchParams.get('embedded')).toBe('true')
    expect(url.searchParams.get('usp')).toBe('pp_url')
    expect(url.searchParams.get('entry.1')).toBe('Phone')
    expect(url.searchParams.get('entry.2')).toBe('5 mile loop & coffee')
    expect(url.searchParams.get('entry.3')).toBe('Fishers')
  })

  it('leaves out answers it has no question for, or no value for', () => {
    const url = new URL(feedbackFormUrl({ device: 'Computer', request: 'a loop', area: null }, BASE, { device: 'entry.1', request: '' }))
    expect([...url.searchParams.keys()].sort()).toEqual(['embedded', 'entry.1', 'usp'])
    expect(feedbackFormUrl({}, BASE, FIELDS)).toBe(`${BASE}?embedded=true`)
  })

  it('keeps a long request short and shows the placeholder without a form', () => {
    const url = new URL(feedbackFormUrl({ request: 'x'.repeat(2000) }, BASE, FIELDS))
    expect(url.searchParams.get('entry.2')).toHaveLength(500)
    expect(feedbackFormUrl({ device: 'Phone' }, '', FIELDS)).toBe('')
  })
})

describe('deviceFromBrowser', () => {
  it('tells phones, tablets and computers apart', () => {
    expect(deviceFromBrowser('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148')).toBe('Phone')
    expect(deviceFromBrowser('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130 Mobile Safari/537.36')).toBe('Phone')
    expect(deviceFromBrowser('Mozilla/5.0 (Linux; Android 14; SM-X710) Chrome/130 Safari/537.36')).toBe('Tablet')
    expect(deviceFromBrowser('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)')).toBe('Tablet')
    // iPadOS asks for desktop sites, as a Mac with a touch screen.
    expect(deviceFromBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5)).toBe('Tablet')
    expect(deviceFromBrowser('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 0)).toBe('Computer')
    expect(deviceFromBrowser('Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130')).toBe('Computer')
  })
})

describe('areaName', () => {
  it('names the town and state from a Mapbox place', () => {
    expect(areaName({ text: 'Fishers', context: [{ id: 'postcode.1', text: '46038' }, { id: 'region.2', text: 'Indiana' }] })).toBe('Fishers, Indiana')
    expect(areaName({ text: 'Fishers' })).toBe('Fishers')
    expect(areaName({ text: ' ' })).toBeNull()
    expect(areaName(undefined)).toBeNull()
  })
})
