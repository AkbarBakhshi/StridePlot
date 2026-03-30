import { create } from 'zustand'
import type { RouteResponse, ChatMessage } from './types'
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

  generateRoute: (prompt: string) => Promise<void>
  clearRoute: () => void
  setHome: (lat: number, lng: number) => void
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export const useAppStore = create<AppState>((set) => ({
  currentRoute: null,
  isGenerating: false,
  routeHistory: [],
  messages: [],
  homeLat: null,
  homeLng: null,
  defaultPace: 9,
  preferredUnits: 'miles',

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

    await new Promise((r) => setTimeout(r, MOCK_DELAY_MS))

    const route: RouteResponse = { ...MOCK_ROUTE, id: makeId() }

    const assistantMsg: ChatMessage = {
      id: makeId(),
      role: 'assistant',
      content: route.summary,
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
