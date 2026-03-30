import { create } from 'zustand'
import type { RouteResponse, ChatMessage, ParsedRouteRequest } from './types'
import { MOCK_ROUTE, MOCK_DELAY_MS } from './mock-data'

interface AppState {
  currentRoute: RouteResponse | null
  isGenerating: boolean
  routeHistory: RouteResponse[]
  messages: ChatMessage[]
  homeLat: number | null
  homeLng: number | null
  defaultPace: number
  preferredUnits: 'miles' | 'km'
  lastParsed: ParsedRouteRequest | null

  generateRoute: (prompt: string) => Promise<void>
  clearRoute: () => void
  setHome: (lat: number, lng: number) => void
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export const useAppStore = create<AppState>((set, get) => ({
  currentRoute: null,
  isGenerating: false,
  routeHistory: [],
  messages: [],
  homeLat: null,
  homeLng: null,
  defaultPace: 9,
  preferredUnits: 'miles',
  lastParsed: null,

  generateRoute: async (prompt: string) => {
    const userMsg: ChatMessage = {
      id: makeId(),
      role: 'user',
      content: prompt,
      timestamp: new Date(),
    }
    const typingMsg: ChatMessage = {
      id: makeId(),
      role: 'assistant',
      content: '',
      timestamp: new Date(),
      isTyping: true,
    }

    set((s) => ({
      messages: [...s.messages, userMsg, typingMsg],
      isGenerating: true,
    }))

    // Build conversation history from prior messages (excluding typing indicators)
    const history = get().messages
      .filter((m) => !m.isTyping)
      .map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))

    const { homeLat, homeLng } = get()
    const user_location =
      homeLat !== null && homeLng !== null ? { lat: homeLat, lng: homeLng } : undefined

    let interpretation: string | null = null

    try {
      const res = await fetch('/api/parse-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ prompt, conversation_history: history, user_location }),
      })

      if (res.ok) {
        const data = await res.json()
        interpretation = data.interpretation ?? null
        set({ lastParsed: data.parsed ?? null })
      }
    } catch {
      // Fall through to mock route on parse failure
    }

    // TODO: replace with real route generation once backend is ready
    await new Promise((r) => setTimeout(r, MOCK_DELAY_MS))
    const route: RouteResponse = { ...MOCK_ROUTE, id: makeId() }

    const assistantContent = interpretation
      ? `${interpretation}\n\n${route.summary}`
      : route.summary

    const assistantMsg: ChatMessage = {
      id: makeId(),
      role: 'assistant',
      content: assistantContent,
      timestamp: new Date(),
      routeId: route.id,
    }

    set((s) => ({
      currentRoute: route,
      isGenerating: false,
      routeHistory: [...s.routeHistory, route],
      messages: [...s.messages.filter((m) => !m.isTyping), assistantMsg],
    }))
  },

  clearRoute: () => set({ currentRoute: null }),

  setHome: (lat, lng) => set({ homeLat: lat, homeLng: lng }),
}))
