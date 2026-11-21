import { Redis } from '@upstash/redis'

/**
 * The app's Upstash Redis, shared by the rate limits (`api-guard.ts`) and share links
 * (`shared-route-store.ts`). Configured by UPSTASH_REDIS_REST_URL / _TOKEN, or the
 * KV_REST_API_URL / _TOKEN names the Vercel integration sets. Null without them: callers then
 * keep their data in this process's memory.
 */
let client: Redis | null | undefined

export function getRedis(): Redis | null {
  if (client !== undefined) return client
  const url = process.env.UPSTASH_REDIS_REST_URL ?? process.env.KV_REST_API_URL
  const token = process.env.UPSTASH_REDIS_REST_TOKEN ?? process.env.KV_REST_API_TOKEN
  client = url && token ? new Redis({ url, token }) : null
  return client
}

/** Keys are prefixed so the database can be shared with other apps. */
export const REDIS_PREFIX = 'strideplot'
