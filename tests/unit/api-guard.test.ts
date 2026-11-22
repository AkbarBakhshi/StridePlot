import { describe, expect, it } from 'vitest'
import {
  checkLimits,
  clientKey,
  limitMessage,
  memoryCounter,
  rateLimitsEnabled,
  readJsonBody,
  type RouteLimits,
} from '@/lib/api-guard'
import { describeLimits, PER_CALLER } from '@/lib/rate-limits'

const limits: RouteLimits = {
  name: 'test',
  perCaller: [{ max: 2, windowSeconds: 60 }],
  overall: [{ max: 3, windowSeconds: 3600 }],
  maxBodyBytes: 20,
}

describe('checkLimits', () => {
  it('lets a caller through up to the limit, then says how long to wait', async () => {
    let now = 1_000_000
    const counts = memoryCounter(() => now)
    expect(await checkLimits(limits, 'a', counts, now)).toBeNull()
    expect(await checkLimits(limits, 'a', counts, now)).toBeNull()
    const hit = await checkLimits(limits, 'a', counts, now)
    expect(hit).toEqual({ scope: 'caller', retryAfterSeconds: 60 })
    // A new window starts once the old one is over.
    now += 61_000
    expect(await checkLimits(limits, 'a', counts, now)).toBeNull()
  })

  it('caps everyone together, whoever is asking', async () => {
    const counts = memoryCounter(() => 0)
    for (const caller of ['a', 'b', 'c']) expect(await checkLimits(limits, caller, counts, 0)).toBeNull()
    expect(await checkLimits(limits, 'd', counts, 0)).toMatchObject({ scope: 'overall' })
  })

  it("keeps each route's counts apart", async () => {
    const counts = memoryCounter(() => 0)
    const other = { ...limits, name: 'other' }
    await checkLimits(limits, 'a', counts, 0)
    await checkLimits(limits, 'a', counts, 0)
    expect(await checkLimits(other, 'a', counts, 0)).toBeNull()
  })
})

describe('limitMessage', () => {
  it('tells the runner when to come back, without words the app would replace', () => {
    expect(limitMessage({ scope: 'caller', retryAfterSeconds: 30 })).toMatch(/in a minute/)
    expect(limitMessage({ scope: 'caller', retryAfterSeconds: 1500 })).toMatch(/in 25 minutes/)
    expect(limitMessage({ scope: 'caller', retryAfterSeconds: 7200 })).toMatch(/in 2 hours/)
    expect(limitMessage({ scope: 'caller', retryAfterSeconds: 3600 })).toMatch(/in an hour/)
    expect(limitMessage({ scope: 'overall', retryAfterSeconds: 5000 })).toMatch(/today/)
    for (const scope of ['caller', 'overall'] as const) {
      expect(limitMessage({ scope, retryAfterSeconds: 100 })).not.toMatch(/parse|\b5\d\d\b/i)
    }
  })
})

describe('clientKey', () => {
  it('uses the address the platform reports', () => {
    expect(clientKey(new Headers({ 'x-real-ip': '1.2.3.4', 'x-forwarded-for': '9.9.9.9' }))).toBe('1.2.3.4')
    expect(clientKey(new Headers({ 'x-forwarded-for': '5.6.7.8, 10.0.0.1' }))).toBe('5.6.7.8')
    expect(clientKey(new Headers())).toBe('local')
  })
})

describe('rateLimitsEnabled', () => {
  it('is on in production and off in development unless asked', () => {
    expect(rateLimitsEnabled({ NODE_ENV: 'production' } as NodeJS.ProcessEnv)).toBe(true)
    expect(rateLimitsEnabled({ NODE_ENV: 'production', RATE_LIMIT: 'off' } as NodeJS.ProcessEnv)).toBe(false)
    expect(rateLimitsEnabled({ NODE_ENV: 'development' } as NodeJS.ProcessEnv)).toBe(false)
    expect(rateLimitsEnabled({ NODE_ENV: 'development', RATE_LIMIT: 'on' } as NodeJS.ProcessEnv)).toBe(true)
  })
})

describe('readJsonBody', () => {
  const post = (body: string, headers: Record<string, string> = {}) =>
    new Request('http://localhost/api/x', { method: 'POST', body, headers })

  it('reads a small JSON body', async () => {
    expect(await readJsonBody(post('{"a":1}'), limits)).toEqual({ body: { a: 1 } })
  })

  it('refuses a body over the cap, by its declared or its actual size', async () => {
    const declared = await readJsonBody(post('{}', { 'content-length': '5000' }), limits)
    expect('response' in declared && declared.response.status).toBe(413)
    const actual = await readJsonBody(post(JSON.stringify({ text: 'x'.repeat(50) })), limits)
    expect('response' in actual && actual.response.status).toBe(413)
  })

  it('refuses a body that is not JSON', async () => {
    const result = await readJsonBody(post('not json'), limits)
    expect('response' in result && result.response.status).toBe(400)
  })
})

describe('describeLimits', () => {
  it('reads the limits Settings shows, from the numbers the server enforces', () => {
    expect(describeLimits(PER_CALLER.parse)).toBe('30 an hour · 100 a day')
    expect(describeLimits(PER_CALLER.shareCreate)).toBe('20 an hour')
  })
})
