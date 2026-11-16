import type { AvoidedSection, ChatMessage, GenerateRouteRequest, LiveRoute, ParsedRouteRequest } from './types'

/** How many past conversations to keep. Older ones drop off the end. */
export const MAX_CONVERSATIONS = 20

/**
 * Rough ceiling for the persisted list. A route is tens of kilobytes; this leaves room
 * in localStorage for the open session and the runner profile.
 */
export const MAX_HISTORY_CHARS = 1_500_000

const TITLE_LIMIT = 72

/** The request behind a saved conversation, so reopening it can still re-route. */
export interface SavedRouteRequest {
  start: { lat: number; lng: number }
  start_name: string | null
  geocoded_constraints: Required<NonNullable<GenerateRouteRequest['geocoded_constraints']>>
  interpretation: string
  /** Destination of a point-to-point run. */
  end?: { lat: number; lng: number; name?: string } | null
}

/** One conversation, including the route that was on the map. */
export interface ConversationSnapshot {
  id: string
  title: string
  updatedAt: number
  messages: ChatMessage[]
  currentRoute: LiveRoute | null
  routeAlternatives: LiveRoute[]
  lastParsed: ParsedRouteRequest | null
  lastRequest: SavedRouteRequest | null
  routeVariation: number
  avoidedSections: AvoidedSection[]
}

export interface OpenConversation {
  conversationId: string
  messages: ChatMessage[]
  currentRoute: LiveRoute | null
  routeAlternatives: LiveRoute[]
  lastParsed: ParsedRouteRequest | null
  lastRequest: SavedRouteRequest | null
  routeVariation: number
  avoidedSections: AvoidedSection[]
}

/** A stable fingerprint so an unchanged conversation isn't written again. */
export function conversationSignature(conversation: ConversationSnapshot): string {
  return JSON.stringify([
    conversation.id,
    conversation.messages.map((message) => [message.id, message.content, message.type, message.routeId]),
    conversation.currentRoute?.id ?? null,
    conversation.routeAlternatives.map((route) => route.id),
    conversation.routeVariation,
    conversation.avoidedSections,
    conversation.lastParsed,
    conversation.lastRequest,
  ])
}

/**
 * What to remember about the open conversation. Empty chats are skipped.
 * Typing indicators are left out; they only exist while a reply is in flight.
 */
export function snapshotConversation(state: OpenConversation): ConversationSnapshot | null {
  const messages = state.messages.filter((message) => !message.isTyping)
  if (messages.length === 0 && state.currentRoute == null && state.avoidedSections.length === 0) return null
  const updatedAt = messages.reduce((latest, message) => Math.max(latest, message.timestamp), 0) || Date.now()
  return {
    id: state.conversationId,
    title: conversationTitle(messages, state.currentRoute),
    updatedAt,
    messages,
    currentRoute: state.currentRoute,
    routeAlternatives: state.routeAlternatives,
    lastParsed: state.lastParsed,
    lastRequest: state.lastRequest,
    routeVariation: state.routeVariation,
    avoidedSections: state.avoidedSections,
  }
}

export function conversationTitle(messages: ChatMessage[], route: LiveRoute | null): string {
  const firstUser = messages.find((message) => message.role === 'user' && message.content.trim())
  if (firstUser) return clip(firstUser.content)
  if (route?.summary.trim()) return clip(route.summary)
  if (route) return `${route.distance_miles.toFixed(1)} mi route`
  const first = messages.find((message) => message.content.trim())
  if (first) return clip(first.content)
  return 'Marked sections'
}

/** Newest first, one entry per id, dropping the oldest past the caps. */
export function withConversation(
  conversations: ConversationSnapshot[],
  incoming: ConversationSnapshot,
  limits: { maxCount?: number; maxChars?: number } = {}
): ConversationSnapshot[] {
  const maxCount = limits.maxCount ?? MAX_CONVERSATIONS
  const maxChars = limits.maxChars ?? MAX_HISTORY_CHARS
  let list = [incoming, ...conversations.filter((conversation) => conversation.id !== incoming.id)].sort(
    (a, b) => b.updatedAt - a.updatedAt || (a.id === incoming.id ? -1 : b.id === incoming.id ? 1 : 0)
  )
  list = list.slice(0, maxCount)
  while (list.length > 1 && JSON.stringify(list).length > maxChars) {
    const oldest = list.reduce((a, b) => (a.updatedAt <= b.updatedAt ? a : b))
    if (oldest.id === incoming.id) break
    list = list.filter((conversation) => conversation.id !== oldest.id)
  }
  return list
}

/** "3:04 PM", "Yesterday", a weekday, or a short date. */
export function formatConversationWhen(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp)
  const today = new Date(now)
  const startOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()
  const startOfDate = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
  const dayDiff = Math.round((startOfToday - startOfDate) / 86_400_000)
  if (dayDiff === 0) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  if (dayDiff === 1) return 'Yesterday'
  if (dayDiff > 1 && dayDiff < 7) return date.toLocaleDateString(undefined, { weekday: 'short' })
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

function clip(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim()
  if (oneLine.length <= TITLE_LIMIT) return oneLine
  return `${oneLine.slice(0, TITLE_LIMIT - 1).trimEnd()}…`
}
