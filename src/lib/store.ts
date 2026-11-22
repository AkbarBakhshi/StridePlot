import { create, type StateCreator } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import type {
  AddStopResponse,
  AvoidedSection,
  ChatMessage,
  ConversationTurn,
  GenerateRouteRequest,
  LiveRoute,
  ParsedRouteRequest,
  StopPlace,
} from './types'
import { addStop, parseAndGeocode, generateRoute, reverseGeocode } from './api'
import { formatDistance, formatMarker } from './units'
import { snapshotConversation, type ConversationSnapshot, type SavedRouteRequest } from './chat-history'
import type { SharedRoute } from './shared-route-store'
import { useChatHistoryStore } from './chat-history-store'
import { leadCaveats, routeNotes } from './orchestrator/runner-needs'
import { planDistance } from './distance-plan'
import { validPace } from './pace'
import { describeParsed, describeRemembered } from './parsed-summary'
import { buildRouteFacts } from './route-facts'
import { useProfileStore } from './profile-store'
import { isFreshLocation, locationBlockedChatMessage, type UserLocation } from './location'

const METERS_PER_MILE = 1609.344

/** The request in flight, so Stop can cancel it. `prompt` is handed back to the input box. */
let activeRequest: { controller: AbortController; prompt: string | null } | null = null

/** What to tell the runner when a request fails, without the technical detail. */
function friendlyError(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (/failed to fetch|networkerror|load failed/i.test(message)) {
    return "I couldn't reach the server. Check your connection and try again."
  }
  if (/parse|\b5\d\d\b/i.test(message)) return "I couldn't read that request just now. Try again in a moment."
  return message || 'Something went wrong. Please try again.'
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}

export type LoadingPhase = 'idle' | 'parsing' | 'generating' | 'complete' | 'error'

/** Ordered pipeline stages shown in the chat timeline while a route is being built. */
export type LoadingPipelineStep = 'parse' | 'start' | 'route'

type LastRouteRequest = SavedRouteRequest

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
  /** Stable id for the open chat, so follow-ups update one history entry instead of starting another. */
  conversationId: string
  messages: ChatMessage[]
  /**
   * Where the runner is, found by the map ("Show my location", first visit) or by a chat request
   * from their current location. Not saved: a reload asks the browser again (no prompt once allowed).
   */
  userLocation: UserLocation | null
  /** Centre of the map, used to look for named places before the runner's location is known. */
  mapCenter: { lat: number; lng: number } | null
  /** Parsed parameters behind the route currently on the map. */
  lastParsed: ParsedRouteRequest | null
  /** Start and geocoded constraints behind the route on the map, for re-routing without the parser. */
  lastRequest: LastRouteRequest | null
  /** Bumped on "show me a different one" so the same parameters produce a new route shape. */
  routeVariation: number
  /** Sections picked on the map to stay off; applied to every route until removed. */
  avoidedSections: AvoidedSection[]
  /** A start picked on the map; used whenever the request doesn't name one. */
  pinnedStart: { lat: number; lng: number } | null
  /** The point on the route under the cursor on the elevation chart. */
  hoverPoint: { lat: number; lng: number } | null
  /**
   * Stops the runner added to the route on the map, and the route before them, so any one
   * can be taken off again. Only applies while `routeId` is the route on the map.
   */
  stopEdit: { routeId: string; base: LiveRoute; stops: StopPlace[] } | null

  submitPrompt: (prompt: string) => Promise<void>
  /** Stop the request in flight and hand the prompt back for editing. */
  cancelRequest: () => void
  /** An assistant message outside the prompt flow, e.g. after importing runs. */
  postNote: (content: string) => void
  avoidSection: (section: AvoidedSection) => Promise<void>
  removeAvoidedSection: (id: string) => void
  resetConversation: () => void
  /** Put a saved conversation back on screen. */
  openConversation: (conversation: ConversationSnapshot) => void
  /** Drop a saved conversation. The open one is replaced with a blank chat. */
  deleteConversation: (id: string) => void
  clearRoute: () => void
  selectRoute: (routeId: string) => void
  loadSharedRoute: (route: LiveRoute) => void
  /** A route from a share link, in a conversation of its own, refinable when its request came with it. */
  openSharedRoute: (shared: SharedRoute) => void
  prefillPrompt: (prompt: string) => void
  clearDraftPrompt: () => void
  setUserLocation: (location: UserLocation) => void
  setMapCenter: (center: { lat: number; lng: number }) => void
  setPinnedStart: (start: { lat: number; lng: number } | null) => void
  /** "Start runs here" on the map: re-plan the run on the map from there, or say the next one will start there. */
  startFromPin: (start: { lat: number; lng: number }) => Promise<void>
  setHoverPoint: (point: { lat: number; lng: number } | null) => void
  /** The route on the map with a side trip to `stop`, without applying it. */
  previewStop: (stop: StopPlace) => Promise<AddStopResponse>
  /** Put a previewed route with an added stop on the map. */
  applyStop: (stop: StopPlace, preview: AddStopResponse) => void
  /** Take an added stop off the route again. */
  removeAddedStop: (index: number) => Promise<void>
}

function makeId(): string {
  return Math.random().toString(36).slice(2, 10)
}

/** Fields a conversation owns. A new or deleted chat starts from here; the pin stays. */
function blankConversation() {
  return {
    messages: [] as ChatMessage[],
    currentRoute: null,
    routeAlternatives: [] as LiveRoute[],
    lastParsed: null,
    lastRequest: null,
    routeVariation: 0,
    avoidedSections: [] as AvoidedSection[],
    stopEdit: null,
    draftPrompt: null,
    hoverPoint: null,
    loadingPhase: 'idle' as const,
    loadingPipelineStep: null,
    loadingPipelineDetail: '',
  }
}

function settledConversation(hasRoute: boolean) {
  return {
    draftPrompt: null,
    hoverPoint: null,
    loadingPhase: (hasRoute ? 'complete' : 'idle') as LoadingPhase,
    loadingPipelineStep: null,
    loadingPipelineDetail: '',
  }
}

function describeFailedGeocodes(failed: Array<{ raw_text: string }>): string {
  if (failed.length === 0) return ''
  const names = failed.map((f) => `"${f.raw_text}"`).join(', ')
  return ` Note: I couldn't find ${names} on the map, so ${failed.length === 1 ? 'it was' : 'they were'} ignored.`
}

const createAppState: StateCreator<AppState, [['zustand/persist', unknown]]> = (set, get) => {
  const failWith = (content: string) =>
    set((s) => ({
      messages: [
        ...s.messages.filter((m) => !m.isTyping),
        { id: makeId(), role: 'assistant', content, timestamp: Date.now(), type: 'error' },
      ],
      loadingPhase: 'error',
      loadingPipelineStep: null,
      loadingPipelineDetail: '',
    }))

  /** What /api/generate-route was sent for the route on the map, so it can be judged the same way again. */
  const routeRequest = (parsed: ParsedRouteRequest, request: LastRouteRequest): GenerateRouteRequest => {
    const profile = useProfileStore.getState()
    const reachMiles = planDistance(parsed.distance).maxMiles
    const familiarCells = profile.familiarCellsNear(request.start, (reachMiles * 0.6 + 1) * METERS_PER_MILE)
    return {
      parsed: parsed as unknown as Record<string, unknown>,
      start: request.start,
      geocoded_constraints: request.geocoded_constraints,
      interpretation: request.interpretation,
      variation: get().routeVariation,
      avoid_lines: get().avoidedSections,
      familiar_cells: familiarCells.length > 0 ? familiarCells : undefined,
      end: request.end ?? undefined,
      pace_minutes_per_mile: profile.pace,
      units: profile.units,
    }
  }

  /** Generate with the runner's map edits applied, then show the result in the chat. */
  const generateAndPresent = async (options: {
    parsed: ParsedRouteRequest
    request: LastRouteRequest
    variation: number
    signal: AbortSignal
    messagePrefix?: string
    messageSuffix?: string
  }) => {
    const { parsed, request, variation, signal, messagePrefix = '', messageSuffix = '' } = options
    const reachMiles = planDistance(parsed.distance).maxMiles
    const familiarCells = useProfileStore
      .getState()
      .familiarCellsNear(request.start, (reachMiles * 0.6 + 1) * METERS_PER_MILE)
    const routeResult = await generateRoute(
      parsed,
      request.start,
      request.geocoded_constraints,
      request.interpretation,
      variation,
      {
        avoid_lines: get().avoidedSections,
        familiar_cells: familiarCells.length > 0 ? familiarCells : undefined,
        end: request.end ?? undefined,
        pace_minutes_per_mile: useProfileStore.getState().pace,
        units: useProfileStore.getState().units,
      },
      signal
    )
    signal.throwIfAborted()

    if (!routeResult.success || !routeResult.route) {
      failWith(routeResult.error ?? 'Could not generate a route. Try a different location or distance.')
      return
    }

    const route = routeResult.route
    const routeOptions = [route, ...(routeResult.alternatives ?? [])]
    const failures = route.score?.failures ?? []
    const warnings = route.score?.warnings ?? []
    const caveats = leadCaveats(failures, warnings)
    const moreNotes = routeNotes(failures, warnings).length - caveats.length
    const caveatNote =
      caveats.length > 0
        ? ` ${caveats.length > 1 ? 'Caveats' : 'Caveat'}: ${caveats.join('; ')}.${moreNotes > 0 ? ` (${moreNotes} more on the route card.)` : ''}`
        : ''
    const requestNote = routeResult.notes?.length ? ` ${routeResult.notes.join(' ')}` : ''
    const alternativesNote = routeOptions.length > 1 ? ` Review ${routeOptions.length} route options below.` : ''
    const assistantMsg: ChatMessage = {
      id: makeId(),
      role: 'assistant',
      content: messagePrefix + route.summary + requestNote + caveatNote + alternativesNote + messageSuffix,
      timestamp: Date.now(),
      routeId: route.id,
      routeFacts: buildRouteFacts(route, request.start_name),
      understood: describeParsed(parsed, useProfileStore.getState().units),
    }

    set((s) => ({
      currentRoute: route,
      routeAlternatives: routeOptions,
      lastParsed: parsed,
      lastRequest: request,
      routeVariation: variation,
      loadingPhase: 'complete',
      loadingPipelineStep: null,
      loadingPipelineDetail: '',
      routeHistory: [...s.routeHistory, route],
      messages: [...s.messages.filter((m) => !m.isTyping), assistantMsg],
    }))
  }

  return {
    currentRoute: null,
    routeAlternatives: [],
    draftPrompt: null,
    promptFocusToken: 0,
    loadingPhase: 'idle',
    loadingPipelineStep: null,
    loadingPipelineDetail: '',
    routeHistory: [],
    conversationId: makeId(),
    messages: [],
    userLocation: null,
    mapCenter: null,
    lastParsed: null,
    lastRequest: null,
    routeVariation: 0,
    avoidedSections: [],
    pinnedStart: null,
    hoverPoint: null,
    stopEdit: null,

    previewStop: async (stop) => {
      const { currentRoute, lastParsed, lastRequest, stopEdit } = get()
      if (!currentRoute || !lastParsed || !lastRequest) {
        return { success: false, error: 'Stops can be added to routes planned in this chat.' }
      }
      const added = stopEdit?.routeId === currentRoute.id ? stopEdit.stops : []
      if (added.some((s) => s.lat === stop.lat && s.lng === stop.lng)) {
        return { success: false, error: 'That stop is already on the route.' }
      }
      return addStop({ request: routeRequest(lastParsed, lastRequest), route: currentRoute, stop }).catch((error) => ({
        success: false,
        error: friendlyError(error),
      }))
    },

    applyStop: (stop, preview) => {
      const { currentRoute, stopEdit } = get()
      if (!currentRoute || !preview.route) return
      const editing = stopEdit?.routeId === currentRoute.id
      const base = editing ? stopEdit.base : currentRoute
      const stops = [...(editing ? stopEdit.stops : []), stop]
      // Named after the option it came from, so the map and the option list treat it as that option.
      const route = { ...preview.route, id: `${base.id}+${stops.length}` }
      const units = useProfileStore.getState().units
      const at = route.pois?.find((p) => p.type === stop.type && p.lat === stop.lat && p.lng === stop.lng)?.mile
      const change = preview.added_miles ?? route.distance_miles - currentRoute.distance_miles
      const content =
        `Added the ${stop.type === 'water' ? 'water fountain' : 'restroom'}${at != null ? ` at ${formatMarker(at, units)}` : ''}: ` +
        `${change >= 0 ? '+' : '−'}${formatDistance(Math.abs(change), units)}, now ${formatDistance(route.distance_miles, units)}.` +
        (preview.distance_note ? ` That's ${preview.distance_note.replace(/^[^,]+, /, '')}.` : '')
      set((s) => ({
        currentRoute: route,
        routeAlternatives: s.routeAlternatives.map((r) => (r.id === currentRoute.id ? route : r)),
        routeHistory: [...s.routeHistory, route],
        stopEdit: { routeId: route.id, base, stops },
        messages: [
          ...s.messages,
          {
            id: makeId(),
            role: 'assistant',
            content,
            timestamp: Date.now(),
            routeId: route.id,
            routeFacts: buildRouteFacts(route, s.lastRequest?.start_name ?? null),
          },
        ],
      }))
    },

    removeAddedStop: async (index) => {
      const { currentRoute, stopEdit, lastParsed, lastRequest } = get()
      if (!currentRoute || stopEdit?.routeId !== currentRoute.id || !lastParsed || !lastRequest) return
      const removed = stopEdit.stops[index]
      const remaining = stopEdit.stops.filter((_, i) => i !== index)
      // The route without the stop is the one before any stop, with the others added again.
      let route = stopEdit.base
      let distanceNote: string | undefined
      for (const stop of remaining) {
        const result = await addStop({ request: routeRequest(lastParsed, lastRequest), route, stop }).catch(() => null)
        if (!result?.success || !result.route) {
          get().postNote("I couldn't take that stop off just now. Try again.")
          return
        }
        route = { ...result.route, id: `${stopEdit.base.id}+${remaining.indexOf(stop) + 1}` }
        distanceNote = result.distance_note
      }
      const units = useProfileStore.getState().units
      const content =
        `Took the ${removed.type === 'water' ? 'water fountain' : 'restroom'} off the route: now ${formatDistance(route.distance_miles, units)}.` +
        (distanceNote ? ` That's ${distanceNote.replace(/^[^,]+, /, '')}.` : '')
      set((s) => ({
        currentRoute: route,
        routeAlternatives: s.routeAlternatives.map((r) => (r.id === currentRoute.id ? route : r)),
        stopEdit: remaining.length > 0 ? { routeId: route.id, base: stopEdit.base, stops: remaining } : null,
        messages: [
          ...s.messages,
          {
            id: makeId(),
            role: 'assistant',
            content,
            timestamp: Date.now(),
            routeId: route.id,
            routeFacts: buildRouteFacts(route, s.lastRequest?.start_name ?? null),
          },
        ],
      }))
    },

    postNote: (content) =>
      set((s) => ({
        messages: [...s.messages, { id: makeId(), role: 'assistant', content, timestamp: Date.now() }],
      })),

    avoidSection: async (section) => {
      const { lastParsed, lastRequest, routeVariation, loadingPhase } = get()
      if (loadingPhase === 'parsing' || loadingPhase === 'generating') return
      set((s) => ({ avoidedSections: [...s.avoidedSections, section] }))
      if (!lastParsed || !lastRequest) return

      set((s) => ({
        messages: [
          ...s.messages,
          { id: makeId(), role: 'user', content: `Avoid ${section.name} (marked on the map)`, timestamp: Date.now() },
          { id: makeId(), role: 'assistant', content: '', timestamp: Date.now(), isTyping: true },
        ],
        loadingPhase: 'generating',
        loadingPipelineStep: 'route',
        loadingPipelineDetail: `Re-routing around ${section.name}…`,
      }))
      const controller = new AbortController()
      activeRequest = { controller, prompt: null }
      try {
        await generateAndPresent({
          parsed: lastParsed,
          request: lastRequest,
          variation: routeVariation,
          signal: controller.signal,
        })
      } catch (error) {
        if (isAbort(error)) return
        failWith(friendlyError(error))
      } finally {
        if (activeRequest?.controller === controller) activeRequest = null
      }
    },

    cancelRequest: () => {
      if (!activeRequest) return
      const { controller, prompt } = activeRequest
      activeRequest = null
      controller.abort()
      set((s) => {
        const messages = s.messages.filter((m) => !m.isTyping)
        // Take back the message that started the request; its prompt returns to the input box.
        if (messages[messages.length - 1]?.role === 'user') messages.pop()
        return {
          messages,
          draftPrompt: prompt ?? s.draftPrompt,
          promptFocusToken: s.promptFocusToken + 1,
          loadingPhase: 'idle',
          loadingPipelineStep: null,
          loadingPipelineDetail: '',
        }
      })
    },

    removeAvoidedSection: (id) =>
      set((s) => ({ avoidedSections: s.avoidedSections.filter((section) => section.id !== id) })),

    submitPrompt: async (prompt: string) => {
      const { userLocation: knownLocation, messages, currentRoute, lastParsed, routeVariation, loadingPhase } = get()
      if (loadingPhase === 'parsing' || loadingPhase === 'generating') return
      const controller = new AbortController()
      const { signal } = controller
      activeRequest = { controller, prompt }

      const userMsg: ChatMessage = {
        id: makeId(),
        role: 'user',
        content: prompt,
        timestamp: Date.now(),
      }
      const typingMsg: ChatMessage = {
        id: makeId(),
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        isTyping: true,
      }

      set((s) => ({
        messages: [...s.messages, userMsg, typingMsg],
        loadingPhase: 'parsing',
        loadingPipelineStep: 'parse',
        loadingPipelineDetail: 'Reading your request and geocoding places on the map…',
      }))

      const history: ConversationTurn[] = messages
        .filter((m) => !m.isTyping)
        .map((m) => ({
          role: m.role,
          content: typeof m.content === 'string' ? m.content : m.content != null ? String(m.content) : '',
          route: m.routeFacts,
        }))

      const userLocation = knownLocation ? { lat: knownLocation.lat, lng: knownLocation.lng } : undefined

      const lastStartName =
        [...messages].reverse().find((m) => m.routeFacts)?.routeFacts?.start_name ?? null

      try {
        const profile = useProfileStore.getState()
        const { parsed, interpretation, is_route_request, wants_different_route, remember_preferences, geocoded } =
          await parseAndGeocode(
            prompt,
            history,
            userLocation,
            {
              previous_request: currentRoute ? lastParsed : null,
              current_route: currentRoute ? buildRouteFacts(currentRoute, lastStartName) : null,
              standing_preferences: profile.standingPreferences,
              pace_minutes_per_mile: profile.pace,
              units: profile.units,
              home_location: profile.home,
              proximity: get().pinnedStart ?? get().mapCenter,
            },
            signal
          )
        signal.throwIfAborted()
        if (remember_preferences) profile.updatePreferences(remember_preferences)
        // A pace given in passing is the runner's pace until they give another.
        const statedPace = validPace(parsed.pace_minutes_per_mile)
        if (statedPace) profile.setPace(statedPace)

        // Conversational follow-up — no route generation needed
        if (!is_route_request) {
          const replyMsg: ChatMessage = {
            id: makeId(),
            role: 'assistant',
            content: interpretation,
            timestamp: Date.now(),
          }
          set((s) => ({
            messages: [...s.messages.filter((m) => !m.isTyping), replyMsg],
            loadingPhase: 'complete',
            loadingPipelineStep: null,
            loadingPipelineDetail: '',
          }))
          return
        }

        if (geocoded.coverage_error) {
          failWith(geocoded.coverage_error)
          return
        }

        // Resolve start location: geocoded → home → geolocation
        // The server fills "my current location" from the location sent with the request; that is
        // decided here instead, so a dropped pin still wins and an old location is found again.
        const geocodedStart = geocoded.start?.raw_query === 'current' ? null : geocoded.start
        let start = geocodedStart as { lat: number; lng: number } | null
        const startLocationType = parsed.start_location?.type
        // Will hold the human-readable start name shown to the user
        let startDisplayName: string | null = geocodedStart?.display_name ?? null

        const namedStart = parsed.start_location?.address ?? parsed.start_location?.place_name
        if (!start && startLocationType !== 'current' && namedStart) {
          // Never swap a start the runner named for their own location.
          const errMsg: ChatMessage = {
            id: makeId(),
            role: 'assistant',
            content: `I couldn't find "${namedStart}" on the map. Try a fuller address or a nearby park, or say "from here" to start where you are.`,
            timestamp: Date.now(),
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

        // A pin dropped on the map is where "from here" means.
        const { pinnedStart } = get()
        if (!start && pinnedStart) {
          start = pinnedStart
          startDisplayName = 'the pin you dropped'
        }

        if (!start) {
          const known = get().userLocation
          if (isFreshLocation(known)) {
            // Found a moment ago, by the map or an earlier request: no need to ask the browser again.
            start = { lat: known.lat, lng: known.lng }
            let placeName = known.name
            if (!placeName) {
              set({ loadingPhase: 'generating', loadingPipelineStep: 'start', loadingPipelineDetail: 'Starting from your location…' })
              placeName = await reverseGeocode(known.lat, known.lng)
              if (signal.aborted) return
              const latest = get().userLocation
              if (latest?.at === known.at) set({ userLocation: { ...latest, name: placeName } })
            }
            startDisplayName = placeName
            set({
              loadingPhase: 'generating',
              loadingPipelineStep: 'route',
              loadingPipelineDetail: `Building route from ${placeName}…`,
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
            signal.throwIfAborted()

            if (permissionState === 'denied') {
              const errMsg: ChatMessage = {
                id: makeId(),
                role: 'assistant',
                content: locationBlockedChatMessage(),
                timestamp: Date.now(),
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
              const found: UserLocation = { lat: pos.coords.latitude, lng: pos.coords.longitude, name: null, at: Date.now() }
              // The map draws its blue dot from this too.
              set({ userLocation: found })
              if (signal.aborted) return
              // Reverse geocode so the user can see and verify what location was detected
              const placeName = await reverseGeocode(pos.coords.latitude, pos.coords.longitude)
              if (signal.aborted) return
              if (get().userLocation?.at === found.at) set({ userLocation: { ...found, name: placeName } })
              startDisplayName = placeName
              set({
                loadingPipelineStep: 'route',
                loadingPipelineDetail: `Building route from ${placeName}…`,
              })
            } catch (error) {
              if (signal.aborted) return
              // Blocked at the prompt just now: say how to allow it, as the map does.
              const blocked = (error as Partial<GeolocationPositionError>)?.code === 1
              const hint = blocked
                ? locationBlockedChatMessage()
                : startLocationType === 'current' || startLocationType === 'home'
                  ? "I couldn't access your location — try enabling location services, or include a specific address in your request (e.g., 'starting from 123 Main St, Zionsville')."
                  : "I couldn't determine a start location. Please include an address or neighborhood in your request."
              const errMsg: ChatMessage = {
                id: makeId(),
                role: 'assistant',
                content: hint,
                timestamp: Date.now(),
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
              loadingPipelineDetail: 'Finding paths and scoring surfaces…',
            })
          }
        } else {
          set({
            loadingPhase: 'generating',
            loadingPipelineStep: 'route',
            loadingPipelineDetail: 'Finding paths and scoring surfaces…',
          })
        }

        if (!start) {
          const errMsg: ChatMessage = {
            id: makeId(),
            role: 'assistant',
            content:
              "I couldn't determine a start location. Please include an address or neighborhood in your request, or enable location services.",
            timestamp: Date.now(),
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

        // Prepend the detected start location so the user can see and correct it if wrong
        const approximateStart = geocoded.start?.confidence === 'low' ? geocoded.start : null
        const locationPrefix = approximateStart
          ? `I couldn't find "${approximateStart.raw_query}" exactly, so I started near ${approximateStart.display_name} — share an address if that's not right. `
          : startDisplayName
            ? `Starting near ${startDisplayName}. `
            : ''

        await generateAndPresent({
          parsed,
          request: {
            start,
            start_name: startDisplayName,
            geocoded_constraints: geocoded.geocoded_constraints,
            interpretation,
            end: geocoded.end
              ? { lat: geocoded.end.lat, lng: geocoded.end.lng, name: geocoded.end.display_name }
              : null,
          },
          variation: wants_different_route ? routeVariation + 1 : 0,
          signal,
          messagePrefix: locationPrefix,
          messageSuffix:
            describeRemembered(remember_preferences) +
            (startLocationType === 'home' && !profile.home
              ? ' You haven\'t saved a home yet, so I started from where you are — set one in settings to use "from home".'
              : '') +
            describeFailedGeocodes(geocoded.failed_geocodes),
        })
      } catch (error) {
        // Stopped by the runner: cancelRequest has already tidied up.
        if (isAbort(error)) return
        const errMsg: ChatMessage = {
          id: makeId(),
          role: 'assistant',
          content: friendlyError(error),
          timestamp: Date.now(),
          type: 'error',
          retryPrompt: prompt,
        }
        set((s) => ({
          messages: [...s.messages.filter((m) => !m.isTyping), errMsg],
          loadingPhase: 'error',
          loadingPipelineStep: null,
          loadingPipelineDetail: '',
        }))
      } finally {
        if (activeRequest?.controller === controller) activeRequest = null
      }
    },

    resetConversation: () => {
      activeRequest?.controller.abort()
      activeRequest = null
      // The chat being left is already in history; don't replace it with this blank one.
      if (!snapshotConversation(get())) return
      archiveOpenConversation()
      set({ conversationId: makeId(), ...blankConversation() })
    },

    openConversation: (conversation) => {
      if (conversation.id === get().conversationId) return
      activeRequest?.controller.abort()
      activeRequest = null
      archiveOpenConversation()
      set({
        conversationId: conversation.id,
        messages: conversation.messages,
        currentRoute: conversation.currentRoute,
        routeAlternatives: conversation.routeAlternatives,
        lastParsed: conversation.lastParsed,
        lastRequest: conversation.lastRequest,
        routeVariation: conversation.routeVariation,
        avoidedSections: conversation.avoidedSections,
        ...settledConversation(conversation.currentRoute != null),
      })
    },

    deleteConversation: (id) => {
      discardPendingConversation(id)
      if (get().conversationId === id) {
        activeRequest?.controller.abort()
        activeRequest = null
        set({ conversationId: makeId(), ...blankConversation() })
      }
      useChatHistoryStore.getState().remove(id)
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
        lastParsed: null,
        lastRequest: null,
        routeVariation: 0,
        loadingPhase: 'complete',
        loadingPipelineStep: null,
        loadingPipelineDetail: '',
      }),

    openSharedRoute: ({ route, parsed, request }) => {
      activeRequest?.controller.abort()
      activeRequest = null
      // The open chat goes to history; the shared route starts its own, so it doesn't sit
      // under someone else's conversation.
      if (snapshotConversation(get())) archiveOpenConversation()
      const units = useProfileStore.getState().units
      const refinable = parsed != null && request != null
      set({
        conversationId: makeId(),
        ...blankConversation(),
        currentRoute: route,
        routeAlternatives: [route],
        lastParsed: refinable ? parsed : null,
        lastRequest: refinable ? request : null,
        messages: [
          {
            id: makeId(),
            role: 'assistant',
            content:
              `Someone shared this route with you. ${route.summary}` +
              (refinable
                ? ' Ask for a change — "make it longer", "avoid that road", "add a water stop" — and I\'ll adjust it.'
                : ' Describe a run of your own to plan a new one.'),
            timestamp: Date.now(),
            routeId: route.id,
            routeFacts: buildRouteFacts(route, request?.start_name ?? null),
            ...(refinable ? { understood: describeParsed(parsed, units) } : {}),
          },
        ],
        ...settledConversation(true),
      })
    },

    prefillPrompt: (prompt) =>
      set((s) => ({
        draftPrompt: prompt,
        promptFocusToken: s.promptFocusToken + 1,
      })),

    clearDraftPrompt: () => set({ draftPrompt: null }),

    setUserLocation: (location) => set({ userLocation: location }),

    setMapCenter: (center) => set({ mapCenter: center }),

    setPinnedStart: (start) => set({ pinnedStart: start }),

    startFromPin: async (start) => {
      const { lastParsed, lastRequest, currentRoute, routeVariation, loadingPhase } = get()
      if (loadingPhase === 'parsing' || loadingPhase === 'generating') return
      set({ pinnedStart: start })
      if (!currentRoute || !lastParsed || !lastRequest) {
        set((s) => ({
          messages: [
            ...s.messages,
            {
              id: makeId(),
              role: 'assistant',
              content:
                "Got it — I'll start your runs from the pin you dropped. Describe the run you want, e.g. \"5 miles on trails\".",
              timestamp: Date.now(),
            },
          ],
          promptFocusToken: s.promptFocusToken + 1,
        }))
        return
      }

      set((s) => ({
        messages: [
          ...s.messages,
          { id: makeId(), role: 'user', content: 'Start this run from the pin I dropped', timestamp: Date.now() },
          { id: makeId(), role: 'assistant', content: '', timestamp: Date.now(), isTyping: true },
        ],
        loadingPhase: 'generating',
        loadingPipelineStep: 'route',
        loadingPipelineDetail: 'Re-planning the run from your pin…',
      }))
      const controller = new AbortController()
      activeRequest = { controller, prompt: null }
      try {
        // The same run, from the pin: places, roads to avoid and stops still apply.
        await generateAndPresent({
          parsed: { ...lastParsed, start_location: { type: 'current' } },
          request: { ...lastRequest, start, start_name: 'the pin you dropped' },
          variation: routeVariation,
          signal: controller.signal,
          messagePrefix: 'Starting near the pin you dropped. ',
        })
      } catch (error) {
        if (isAbort(error)) return
        failWith(friendlyError(error))
      } finally {
        if (activeRequest?.controller === controller) activeRequest = null
      }
    },

    setHoverPoint: (point) => set({ hoverPoint: point }),
  }
}

export const useAppStore = create<AppState>()(
  persist(createAppState, {
    name: 'runner-route-session',
    version: 1,
    storage: createJSONStorage(() => localStorage),
    // Rehydrated from AppShell after mount so the server render and first client render match.
    skipHydration: true,
    partialize: (s) => ({
      conversationId: s.conversationId,
      messages: s.messages.filter((m) => !m.isTyping),
      currentRoute: s.currentRoute,
      routeAlternatives: s.routeAlternatives,
      lastParsed: s.lastParsed,
      lastRequest: s.lastRequest,
      routeVariation: s.routeVariation,
      avoidedSections: s.avoidedSections,
      pinnedStart: s.pinnedStart,
      stopEdit: s.stopEdit,
    }),
  })
)

/**
 * History is rehydrated separately. Until AppShell finishes that, keep the latest snapshot
 * aside so a fast "new conversation" can't be overwritten by the empty in-memory list.
 */
let historyReady = false
let pendingSnapshot: ConversationSnapshot | null = null

function discardPendingConversation(id: string) {
  if (pendingSnapshot?.id === id) pendingSnapshot = null
}

function archiveConversationState(state: OpenConversationState): void {
  const snapshot = snapshotConversation(state)
  if (!snapshot) return
  if (!historyReady) {
    pendingSnapshot = snapshot
    return
  }
  useChatHistoryStore.getState().upsert(snapshot)
}

function archiveOpenConversation(): void {
  archiveConversationState(useAppStore.getState())
}

type OpenConversationState = Parameters<typeof snapshotConversation>[0]

/** Call once the chat-history store has rehydrated. */
export function enableChatHistory(): void {
  historyReady = true
  const pending = pendingSnapshot
  pendingSnapshot = null
  // A new chat started before hydration: the one it replaced is no longer on screen.
  if (pending && pending.id !== useAppStore.getState().conversationId) {
    useChatHistoryStore.getState().upsert(pending)
  }
  const { conversationId } = useAppStore.getState()
  // Persist the id for sessions saved before history existed, so a reload updates one entry.
  if (conversationId) useAppStore.setState({ conversationId })
  archiveOpenConversation()
}

useAppStore.subscribe((state) => {
  archiveConversationState(state)
})
