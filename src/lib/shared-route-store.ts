import type { LiveRoute } from './types'

interface SharedRouteEntry {
  id: string
  route: LiveRoute
  createdAt: number
  expiresAt: number
}

const SHARED_ROUTE_TTL_MS = 1000 * 60 * 60 * 24 * 7
const MAX_SHARED_ROUTES = 200

declare global {
  var __runnerRouteSharedRouteStore: Map<string, SharedRouteEntry> | undefined
}

function getStore(): Map<string, SharedRouteEntry> {
  if (!globalThis.__runnerRouteSharedRouteStore) {
    globalThis.__runnerRouteSharedRouteStore = new Map<string, SharedRouteEntry>()
  }

  return globalThis.__runnerRouteSharedRouteStore
}

export function saveSharedRoute(route: LiveRoute): string {
  const store = getStore()
  pruneExpiredRoutes(store)

  const id = crypto.randomUUID()
  store.set(id, {
    id,
    route,
    createdAt: Date.now(),
    expiresAt: Date.now() + SHARED_ROUTE_TTL_MS,
  })

  pruneOverflow(store)
  return id
}

export function getSharedRoute(id: string): LiveRoute | null {
  const store = getStore()
  const entry = store.get(id)

  if (!entry) return null
  if (entry.expiresAt < Date.now()) {
    store.delete(id)
    return null
  }

  return entry.route
}

function pruneExpiredRoutes(store: Map<string, SharedRouteEntry>) {
  const now = Date.now()
  for (const [id, entry] of store.entries()) {
    if (entry.expiresAt < now) {
      store.delete(id)
    }
  }
}

function pruneOverflow(store: Map<string, SharedRouteEntry>) {
  if (store.size <= MAX_SHARED_ROUTES) return

  const oldestEntries = [...store.entries()]
    .sort((a, b) => a[1].createdAt - b[1].createdAt)
    .slice(0, store.size - MAX_SHARED_ROUTES)

  for (const [id] of oldestEntries) {
    store.delete(id)
  }
}
