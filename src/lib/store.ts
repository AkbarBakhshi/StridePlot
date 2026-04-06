import { create } from 'zustand'
import type { LiveRoute, ChatMessage } from './types'
import { parseAndGeocode, generateRoute, reverseGeocode } from './api'

export type LoadingPhase = 'idle' | 'parsing' | 'generating' | 'complete' | 'error'

/** Ordered pipeline stages shown in the chat timeline while a route is being built. */
export type LoadingPipelineStep = 'parse' | 'start' | 'route'

interface AppState {
  currentRoute: LiveRoute | null
  routeAlternatives: LiveRoute[]
  draftPrompt: string | null
  promptFocusToken: number
  loadingPhase: LoadingPhase
  /** Current stage in the route pipeline; null when idle or not applicable. */
  loadingPipelineStep: LoadingPipelineStep | null
  /** Short line of detail for the active pipeline stage (shown under the step title). */
  loadingPipelineDetail: string
  routeHistory: LiveRoute[]
  messages: ChatMessage[]
  homeLat: number | null
  homeLng: number | null
  defaultPace: number
  preferredUnits: 'miles' | 'km'
  lastParsed: Record<string, unknown> | null

  submitPrompt: (prompt: string) => Promise<void>
  clearRoute: () => void
  selectRoute: (routeId: string) => void
  loadSharedRoute: (route: LiveRoute) => void
  prefillPrompt: (prompt: string) => void
  clearDraftPrompt: () => void
  setHome: (lat: number, lng: number) => void
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

export const useAppStore = create<AppState>((set, get) => ({
  currentRoute: null,
  routeAlternatives: [],
  draftPrompt: null,
  promptFocusToken: 0,
  loadingPhase: 'idle',
  loadingPipelineStep: null,
  loadingPipelineDetail: '',
  routeHistory: [],
  messages: [],
  homeLat: null,
  homeLng: null,
  defaultPace: 9,
  preferredUnits: 'miles',
  lastParsed: null,

  submitPrompt: async (prompt: string) => {
    const { homeLat, homeLng, messages } = get()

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
      loadingPhase: 'parsing',
      loadingPipelineStep: 'parse',
      loadingPipelineDetail: 'Reading your request and geocoding places on the map…',
    }))

    const history = messages
      .filter((m) => !m.isTyping)
      .map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: typeof m.content === 'string' ? m.content : m.content != null ? String(m.content) : '',
      }))

    const userLocation =
      homeLat !== null && homeLng !== null ? { lat: homeLat, lng: homeLng } : undefined

    try {
      const { parsed, interpretation, is_route_request, geocoded } = await parseAndGeocode(
        prompt,
        history,
        userLocation
      )

      set({ lastParsed: parsed })

      // Conversational follow-up — no route generation needed
      if (!is_route_request) {
        const replyMsg: ChatMessage = {
          id: makeId(),
          role: 'assistant',
          content: interpretation,
          timestamp: new Date(),
        }
        set((s) => ({
          messages: [...s.messages.filter((m) => !m.isTyping), replyMsg],
          loadingPhase: 'complete',
          loadingPipelineStep: null,
          loadingPipelineDetail: '',
        }))
        return
      }

      // Resolve start location: geocoded → home → geolocation
      let start = geocoded.start as { lat: number; lng: number } | null
      const startLocationType = (parsed.start_location as Record<string, unknown> | undefined)?.type
      // Will hold the human-readable start name shown to the user
      let startDisplayName: string | null = geocoded.start?.display_name ?? null

      // Persist geocoded start so follow-up prompts don't re-trigger geolocation
      if (start && homeLat === null && homeLng === null) {
        set({ homeLat: start.lat, homeLng: start.lng })
      }

      if (!start) {
        if (homeLat !== null && homeLng !== null) {
          start = { lat: homeLat, lng: homeLng }
          set({
            loadingPhase: 'generating',
            loadingPipelineStep: 'route',
            loadingPipelineDetail: 'Routing with Valhalla and scoring surfaces…',
          })
        } else if (typeof navigator !== 'undefined' && navigator.geolocation) {
          // Check whether the browser will show a permission dialog or use a cached grant.
          // Either way, show an in-app message so the user knows location is being accessed.
          let permissionState: PermissionState = 'prompt'
          try {
            const status = await navigator.permissions.query({ name: 'geolocation' })
            permissionState = status.state
          } catch {
            // permissions API not supported — proceed as if 'prompt'
          }

          if (permissionState === 'denied') {
            const errMsg: ChatMessage = {
              id: makeId(),
              role: 'assistant',
              content:
                "Location access is blocked in your browser. Please enable it in your browser settings, or include a specific address in your request (e.g., 'starting from 123 Main St, Zionsville').",
              timestamp: new Date(),
              type: 'error',
            }
            set((s) => ({
              messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
              loadingPhase: 'error',
              loadingPipelineStep: null,
              loadingPipelineDetail: '',
            }))
            return
          }

          const locationMsg =
            permissionState === 'granted'
              ? 'Using your saved location permission — detecting coordinates...'
              : 'Requesting your location — please allow access in the browser prompt...'
          set({
            loadingPhase: 'generating',
            loadingPipelineStep: 'start',
            loadingPipelineDetail: locationMsg,
          })

          try {
            const pos = await new Promise<GeolocationPosition>((resolve, reject) => {
              navigator.geolocation.getCurrentPosition(resolve, reject, {
                timeout: 10000,
                enableHighAccuracy: true,
              })
            })
            start = { lat: pos.coords.latitude, lng: pos.coords.longitude }
            set({ homeLat: pos.coords.latitude, homeLng: pos.coords.longitude })
            // Reverse geocode so the user can see and verify what location was detected
            const placeName = await reverseGeocode(pos.coords.latitude, pos.coords.longitude)
            startDisplayName = placeName
            set({
              loadingPipelineStep: 'route',
              loadingPipelineDetail: `Building route from ${placeName}…`,
            })
          } catch {
            const hint =
              startLocationType === 'current'
                ? "I couldn't access your location — try enabling location services, or include a specific address in your request (e.g., 'starting from 123 Main St, Zionsville')."
                : "I couldn't determine a start location. Please include an address or neighborhood in your request."
            const errMsg: ChatMessage = {
              id: makeId(),
              role: 'assistant',
              content: hint,
              timestamp: new Date(),
              type: 'error',
            }
            set((s) => ({
              messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
              loadingPhase: 'error',
              loadingPipelineStep: null,
              loadingPipelineDetail: '',
            }))
            return
          }
        } else {
          set({
            loadingPhase: 'generating',
            loadingPipelineStep: 'route',
            loadingPipelineDetail: 'Routing with Valhalla and scoring surfaces…',
          })
        }
      } else {
        set({
          loadingPhase: 'generating',
          loadingPipelineStep: 'route',
          loadingPipelineDetail: 'Routing with Valhalla and scoring surfaces…',
        })
      }

      if (!start) {
        const errMsg: ChatMessage = {
          id: makeId(),
          role: 'assistant',
          content:
            "I couldn't determine a start location. Please include an address or neighborhood in your request, or enable location services.",
          timestamp: new Date(),
          type: 'error',
        }
        set((s) => ({
          messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
          loadingPhase: 'error',
          loadingPipelineStep: null,
          loadingPipelineDetail: '',
        }))
        return
      }

      const routeResult = await generateRoute(
        parsed,
        start,
        geocoded.geocoded_constraints,
        interpretation
      )

      if (!routeResult.success || !routeResult.route) {
        const errMsg: ChatMessage = {
          id: makeId(),
          role: 'assistant',
          content:
            routeResult.error ??
            'Could not generate a route. Try a different location or distance.',
          timestamp: new Date(),
          type: 'error',
        }
        set((s) => ({
          messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
          loadingPhase: 'error',
          loadingPipelineStep: null,
          loadingPipelineDetail: '',
        }))
        return
      }

      const route = routeResult.route
      const routeOptions = [route, ...(routeResult.alternatives ?? [])]
      // Prepend the detected start location so the user can see and correct it if wrong
      const locationPrefix = startDisplayName
        ? `Starting near ${startDisplayName}. `
        : ''
      const caveat =
        route.score?.failures?.[0] ??
        route.score?.warnings?.[0] ??
        null
      const alternativesNote =
        routeOptions.length > 1
          ? ` Review ${routeOptions.length} route options below.`
          : ''
      const assistantMsg: ChatMessage = {
        id: makeId(),
        role: 'assistant',
        content:
          locationPrefix +
          route.summary +
          (caveat ? ` Caveat: ${caveat}.` : '') +
          alternativesNote,
        timestamp: new Date(),
        routeId: route.id,
      }

      set((s) => ({
        currentRoute: route,
        routeAlternatives: routeOptions,
        loadingPhase: 'complete',
        loadingPipelineStep: null,
        loadingPipelineDetail: '',
        routeHistory: [...s.routeHistory, route],
        messages: [...s.messages.filter((m) => !m.isTyping), assistantMsg],
      }))
    } catch (error) {
      const message =
        error instanceof Error ? error.message : 'Something went wrong. Please try again.'
      const errMsg: ChatMessage = {
        id: makeId(),
        role: 'assistant',
        content: message,
        timestamp: new Date(),
        type: 'error',
      }
      set((s) => ({
        messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
        loadingPhase: 'error',
        loadingPipelineStep: null,
        loadingPipelineDetail: '',
      }))
    }
  },

  clearRoute: () => set({ currentRoute: null, routeAlternatives: [] }),

  selectRoute: (routeId) =>
    set((s) => {
      const selected = s.routeAlternatives.find((route) => route.id === routeId) ?? null
      return selected ? { currentRoute: selected } : {}
    }),

  loadSharedRoute: (route) =>
    set({
      currentRoute: route,
      routeAlternatives: [route],
      loadingPhase: 'complete',
      loadingPipelineStep: null,
      loadingPipelineDetail: '',
    }),

  prefillPrompt: (prompt) =>
    set((s) => ({
      draftPrompt: prompt,
      promptFocusToken: s.promptFocusToken + 1,
    })),

  clearDraftPrompt: () => set({ draftPrompt: null }),

  setHome: (lat, lng) => set({ homeLat: lat, homeLng: lng }),
}))
