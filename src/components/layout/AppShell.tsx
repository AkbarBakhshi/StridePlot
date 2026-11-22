'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { fetchSharedRoute } from '@/lib/api'
import { enableChatHistory, useAppStore } from '@/lib/store'
import { useChatHistoryStore } from '@/lib/chat-history-store'
import { useProfileStore } from '@/lib/profile-store'
import { formatDuration } from '@/lib/pace'
import { formatDistance } from '@/lib/units'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { useMediaQuery } from '@/hooks/useMediaQuery'
import { Logo } from '@/components/shared/Logo'
import { FeedbackButton } from '@/components/shared/FeedbackButton'
import { ChatThread } from '@/components/chat/ChatThread'
import { PromptInput } from '@/components/chat/PromptInput'
import { AppliedPreferences } from '@/components/route/AppliedPreferences'
import { RouteCard } from '@/components/route/RouteCard'
import { HeaderActions } from '@/components/layout/HeaderActions'
import { MapControls } from '@/components/map/MapControls'
import { MapDock, MAP_DOCK_MARGIN, MAP_DOCK_WIDTH } from '@/components/layout/MapDock'
import { IconTip } from '@/components/ui/icon-tip'
import { ChevronUp, PanelLeftClose } from 'lucide-react'
import { mapStyleUrl } from '@/lib/mapbox'
import { useTheme } from 'next-themes'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { cn } from '@/lib/utils'
import { openSheetHeights, settleSheet, type SheetSnap } from '@/lib/sheet-snap'

// Dynamically import the map to avoid SSR issues
const RouteMap = dynamic(
  () => import('@/components/map/RouteMap').then((m) => m.RouteMap),
  { ssr: false }
)

/** Desktop: the chat in a sidebar, or the map full-width with a floating dock. */
type Focus = 'chat' | 'map'

/** Collapsed, the sheet is as tall as its handle and prompt box, so neither is cut off. */
// Half is half the screen, but at least 26rem (up to 70%) so a short phone still has room for
// the reply between the route card and the prompt.
// Keep in step with `openSheetHeights` in lib/sheet-snap.ts, which drags settle against.
const SHEET_HEIGHTS: Record<Exclude<SheetSnap, 'collapsed'>, string> = {
  half: 'max(50dvh, min(26rem, 70dvh))',
  full: '85dvh',
}
const MAP_PADDING = 60
/** Short and wide: a phone on its side. The sheet is then a panel on the left. */
const SIDE_PANEL_QUERY = '(orientation: landscape) and (max-height: 500px)'
/** Room the collapsed sheet takes at the bottom of the map, until it has been measured. */
const COLLAPSED_SHEET_PX = 120
/** A press that moves less than this is a tap on the handle, not a drag. */
const DRAG_START_PX = 6
/** Dragged this far above its collapsed height, the sheet shows its chat. */
const DRAG_OPEN_PX = 48

interface SheetDrag {
  pointerId: number
  startY: number
  startHeight: number
  collapsedHeight: number
  lastY: number
  lastTime: number
  /** px/ms, positive downward. */
  velocity: number
  moved: boolean
}

export function AppShell({ coverage }: { coverage?: string }) {
  const currentRoute = useAppStore((s) => s.currentRoute)
  const routeAlternatives = useAppStore((s) => s.routeAlternatives)
  const selectRoute = useAppStore((s) => s.selectRoute)
  const openSharedRoute = useAppStore((s) => s.openSharedRoute)
  const loadingPhase = useAppStore((s) => s.loadingPhase)
  const avoidedSections = useAppStore((s) => s.avoidedSections)
  const avoidSection = useAppStore((s) => s.avoidSection)
  const previewStop = useAppStore((s) => s.previewStop)
  const applyStop = useAppStore((s) => s.applyStop)
  const canAddStops = useAppStore((s) => s.lastRequest != null && s.loadingPhase !== 'generating' && s.loadingPhase !== 'parsing')
  const pinnedStart = useAppStore((s) => s.pinnedStart)
  const startFromPin = useAppStore((s) => s.startFromPin)
  const hoverPoint = useAppStore((s) => s.hoverPoint)
  const loadingPipelineDetail = useAppStore((s) => s.loadingPipelineDetail)
  const isUpdatingRoute = loadingPhase === 'parsing' || loadingPhase === 'generating'
  const messageCount = useAppStore((s) => s.messages.length)
  const hasMessages = messageCount > 0
  const [sheetSnap, setSheetSnap] = useState<SheetSnap>('collapsed')
  const units = useProfileStore((s) => s.units)
  // The sheet's real height, so routes are framed and the legend sits above it in every state.
  const [sheetSize, setSheetSize] = useState({ width: 0, height: COLLAPSED_SHEET_PX })
  const sheetObserverRef = useRef<ResizeObserver | null>(null)
  const sheetRef = useCallback((node: HTMLDivElement | null) => {
    sheetObserverRef.current?.disconnect()
    if (!node) return
    sheetObserverRef.current = new ResizeObserver(() => {
      const { width, height } = node.getBoundingClientRect()
      setSheetSize({ width: Math.round(width), height: Math.round(height) })
    })
    sheetObserverRef.current.observe(node)
  }, [])
  // Dragging the handle: the sheet follows the finger, then settles on the nearest height.
  const [dragSize, setDragSize] = useState<{ height: number; collapsed: number } | null>(null)
  const dragRef = useRef<SheetDrag | null>(null)
  const collapsedHeightRef = useRef(COLLAPSED_SHEET_PX)
  /** A drag ends with a click on the handle; that click is not a tap. */
  const suppressClickRef = useRef(false)
  useEffect(() => {
    if (sheetSnap === 'collapsed' && dragSize === null) collapsedHeightRef.current = sheetSize.height
  }, [sheetSnap, dragSize, sheetSize.height])
  // A phone on its side is too short for a bottom sheet: the sheet becomes a panel on the left.
  const sidePanel = useMediaQuery(SIDE_PANEL_QUERY)
  const [focus, setFocus] = useState<Focus>('chat')
  const mapRef = useRef<MapLibreMap | null>(null)
  const sharedRouteLoadedRef = useRef(false)
  const { resolvedTheme } = useTheme()
  // Null until the viewport is known; only one layout (and one map) is ever mounted.
  const isDesktop = useIsDesktop()
  const mounted = isDesktop !== null
  const isDark = mounted && resolvedTheme === 'dark'
  const mapStyleSource = mapStyleUrl(isDark)

  const showCenteredPrompt = mounted && !hasMessages && !currentRoute
  // The side panel is always open; the bottom sheet is open unless collapsed.
  const sheetOpen =
    sidePanel ||
    (dragSize ? dragSize.height > dragSize.collapsed + DRAG_OPEN_PX : sheetSnap !== 'collapsed')

  useEffect(() => {
    void (async () => {
      await Promise.all([
        useAppStore.persist.rehydrate(),
        useProfileStore.persist.rehydrate(),
        useChatHistoryStore.persist.rehydrate(),
      ])
      enableChatHistory()
      const { currentRoute: restored, messages } = useAppStore.getState()
      // Back to a route on the map: show the map.
      if (restored) setFocus('map')
      // A first visit on a phone: open the sheet so the welcome and examples show, not just a prompt box.
      else if (messages.length === 0) setSheetSnap('half')
    })()
  }, [])

  // Focus follows the conversation: a reply that comes with a route turns to the map; a reply
  // in words (an answer, a note, an error) or a new chat turns to the chat.
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (state.conversationId !== previous.conversationId) {
          setFocus(state.currentRoute ? 'map' : 'chat')
          return
        }
        if (!state.currentRoute) {
          if (previous.currentRoute) setFocus('chat')
          return
        }
        const last = state.messages[state.messages.length - 1]
        if (!last || last.id === previous.messages[previous.messages.length - 1]?.id) return
        if (last.role !== 'assistant' || last.isTyping) return
        setFocus(last.routeId ? 'map' : 'chat')
      }),
    []
  )

  // On a phone the reply, its caveats and any error live in the sheet: open it when a
  // request starts or finishes, so sending from the collapsed sheet doesn't hide them.
  useEffect(
    () =>
      useAppStore.subscribe((state, previous) => {
        if (state.loadingPhase === previous.loadingPhase || state.loadingPhase === 'idle') return
        setSheetSnap((snap) => (snap === 'collapsed' ? 'half' : snap))
      }),
    []
  )

  useEffect(() => {
    if (!mounted || sharedRouteLoadedRef.current || typeof window === 'undefined') return

    const routeId = new URLSearchParams(window.location.search).get('route')
    if (!routeId) return

    sharedRouteLoadedRef.current = true

    fetchSharedRoute(routeId)
      .then((shared) => {
        openSharedRoute(shared)
      })
      .catch((error) => {
        // An expired link is expected, not a fault: warn, and say so in the chat rather than
        // open a blank map.
        console.warn('[shared-route]', error)
        const message = error instanceof Error && !/fetch|network/i.test(error.message) ? error.message : ''
        useAppStore.getState().postNote(message || "I couldn't open that shared route. Check your connection and the link.")
      })
  }, [openSharedRoute, mounted])

  useEffect(() => {
    if (!mounted || typeof window === 'undefined' || messageCount === 0) return

    const params = new URLSearchParams(window.location.search)
    if (!params.has('route')) return

    params.delete('route')
    const nextQuery = params.toString()
    const nextUrl = nextQuery ? `${window.location.pathname}?${nextQuery}` : window.location.pathname
    window.history.replaceState(null, '', nextUrl)
  }, [messageCount, mounted])

  const handleMapReady = useCallback((map: MapLibreMap) => {
    mapRef.current = map
    // Named places are looked for around what the runner is looking at.
    const rememberCenter = () => {
      const { lat, lng } = map.getCenter()
      useAppStore.getState().setMapCenter({ lat, lng })
    }
    rememberCenter()
    map.on('moveend', rememberCenter)
  }, [])

  // The mobile sheet covers the bottom of the map (or its left, sideways); keep routes clear of it.
  const sheetInset = isDesktop || sidePanel ? 0 : sheetSize.height

  // Map focus also works before there is a route: the dock keeps the prompt to ask for one.
  const mapFocus = !!isDesktop && focus === 'map'

  // ⌘B / Ctrl+B shows or hides the chat, as in editors with a sidebar.
  useEffect(() => {
    if (!isDesktop) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'b' || !(e.metaKey || e.ctrlKey) || e.altKey || e.shiftKey) return
      e.preventDefault()
      setFocus((current) => (current === 'map' ? 'chat' : 'map'))
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [isDesktop])
  // The dock (or a phone's side panel) covers the left of the map; routes are framed beside it.
  const dockInset = mapFocus ? MAP_DOCK_WIDTH + MAP_DOCK_MARGIN : !isDesktop && sidePanel ? sheetSize.width : 0

  const handleRecenter = useCallback(() => {
    if (!mapRef.current || !currentRoute) return
    mapRef.current.fitBounds(
      [
        [currentRoute.bbox[0], currentRoute.bbox[1]],
        [currentRoute.bbox[2], currentRoute.bbox[3]],
      ],
      {
        padding: {
          top: MAP_PADDING,
          left: MAP_PADDING + dockInset,
          right: MAP_PADDING,
          bottom: MAP_PADDING + sheetInset,
        },
        duration: 600,
      }
    )
  }, [currentRoute, sheetInset, dockInset])


  if (isDesktop === null) {
    return <div className="h-dvh w-screen bg-stone-50 dark:bg-stone-900" />
  }

  const map = (
    <>
      <RouteMap
        route={currentRoute}
        mapStyle={mapStyleSource}
        onMapReady={handleMapReady}
        avoidedSections={avoidedSections}
        onAvoidSection={currentRoute ? avoidSection : undefined}
        bottomInset={sheetInset}
        leftInset={dockInset}
        compactLegend={!isDesktop}
        hideLegend={!isDesktop && !sidePanel && sheetSnap === 'full'}
        alternatives={routeAlternatives}
        onSelectAlternative={selectRoute}
        pinnedStart={pinnedStart}
        onPickStart={startFromPin}
        pickStartLabel={currentRoute ? 'Start this run here' : 'Start runs here'}
        hoverPoint={hoverPoint}
        onPreviewStop={currentRoute && canAddStops ? previewStop : undefined}
        onAddStop={applyStop}
      />
      <MapControls onRecenter={handleRecenter} hasRoute={!!currentRoute} />
      {/* Top right in every layout, left of the map's own controls (recenter appears with a route). */}
      <FeedbackButton className={cn('absolute top-3 z-20', currentRoute ? 'right-23' : 'right-12')} />
    </>
  )

  const routeCard = currentRoute && (
    <RouteCard
      route={currentRoute}
      alternatives={routeAlternatives}
      selectedRouteId={currentRoute.id}
      onSelectAlternative={selectRoute}
      isUpdating={isUpdatingRoute}
      updatingDetail={loadingPipelineDetail}
    />
  )

  if (isDesktop) {
    return (
      <div className="flex h-screen w-screen overflow-hidden">
        {/* Sidebar: the chat. Steps aside for the map when a route arrives (see `focus`). */}
        {!mapFocus && (
          <div className="flex w-[40%] min-w-96 max-w-160 flex-col border-r border-stone-200 bg-stone-50 animate-in fade-in slide-in-from-left-4 duration-300 dark:border-stone-800 dark:bg-stone-900">
            {/* Header */}
            <div className="relative z-30 flex min-w-0 items-center gap-2 border-b border-stone-200 px-4 py-4 dark:border-stone-800">
              <div className="min-w-0 flex-1">
                <Logo />
              </div>
              <HeaderActions />
            </div>

            {showCenteredPrompt ? (
              <div className="flex flex-1 items-center justify-center px-4 py-8">
                <div className="w-full max-w-md">
                  <ChatThread coverage={coverage} />
                  <PromptInput />
                  <AppliedPreferences />
                </div>
              </div>
            ) : (
              <>
                {/* Chat thread — scrollable */}
                <div className="flex flex-1 flex-col overflow-hidden">
                  <ChatThread coverage={coverage} />
                </div>

                {/* Route card — appears when route is active, scrollable when expanded */}
                {routeCard && (
                  <div className="max-h-[55vh] overflow-y-auto border-t border-stone-200 px-4 py-3 dark:border-stone-800">
                    {routeCard}
                  </div>
                )}

                {/* Prompt input — pinned to bottom once conversation starts */}
                <div className="border-t border-stone-200 dark:border-stone-800">
                  <AppliedPreferences />
                  <PromptInput />
                </div>
              </>
            )}
          </div>
        )}

        {/* Map */}
        <div className="relative flex-1">
          {map}
          {mapFocus && <MapDock routeCard={routeCard} onOpenChat={() => setFocus('chat')} />}
          {!mapFocus && (
            <div className="absolute left-3 top-3 z-20">
              <IconTip label="Minimize chat (⌘B)">
                <button
                  type="button"
                  onClick={() => setFocus('map')}
                  aria-label="Minimize the chat and show the full map"
                  aria-keyshortcuts="Meta+B Control+B"
                  className="flex h-8 items-center gap-1.5 rounded-lg border border-stone-200 bg-white/95 px-2.5 text-xs font-medium text-stone-700 shadow-sm backdrop-blur-sm hover:bg-white hover:text-stone-900 dark:border-stone-700 dark:bg-stone-900/95 dark:text-stone-200 dark:hover:bg-stone-800"
                >
                  <PanelLeftClose className="h-4 w-4" aria-hidden />
                  Minimize chat
                </button>
              </IconTip>
            </div>
          )}
        </div>
      </div>
    )
  }

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden">
      {/* Full-screen map */}
      <div className="absolute inset-0">{map}</div>

      {/* Bottom sheet */}
      <div
        ref={sheetRef}
        className={cn(
          'absolute z-20 flex flex-col bg-white/95 backdrop-blur-xl shadow-2xl transition-all duration-300 ease-out dark:bg-stone-900/95',
          sidePanel
            ? 'bottom-0 left-0 top-0 w-[min(24rem,50vw)] rounded-r-3xl border-r border-stone-200 pl-[env(safe-area-inset-left)] dark:border-stone-700'
            : 'bottom-0 left-0 right-0 rounded-t-3xl border-t border-stone-200 pb-[env(safe-area-inset-bottom)] dark:border-stone-700'
        )}
        style={
          sidePanel
            ? undefined
            : dragSize
              ? { height: dragSize.height, transition: 'none' }
              : sheetSnap === 'collapsed'
                ? undefined
                : { height: SHEET_HEIGHTS[sheetSnap] }
        }
      >
        {/* Drag handle (not on the side panel, which is always open): drag to resize, tap to open or close */}
        <button
          type="button"
          hidden={sidePanel}
          className="flex w-full cursor-grab touch-none select-none flex-col items-center pb-3 pt-3 active:cursor-grabbing"
          onPointerDown={(event) => {
            const sheet = event.currentTarget.parentElement
            if (!sheet || (event.pointerType === 'mouse' && event.button !== 0)) return
            event.currentTarget.setPointerCapture(event.pointerId)
            const height = sheet.getBoundingClientRect().height
            dragRef.current = {
              pointerId: event.pointerId,
              startY: event.clientY,
              startHeight: height,
              collapsedHeight: sheetSnap === 'collapsed' ? height : collapsedHeightRef.current,
              lastY: event.clientY,
              lastTime: event.timeStamp,
              velocity: 0,
              moved: false,
            }
          }}
          onPointerMove={(event) => {
            const drag = dragRef.current
            if (!drag || drag.pointerId !== event.pointerId) return
            const dy = event.clientY - drag.startY
            if (!drag.moved && Math.abs(dy) < DRAG_START_PX) return
            drag.moved = true
            const dt = event.timeStamp - drag.lastTime
            if (dt > 0) drag.velocity = 0.8 * ((event.clientY - drag.lastY) / dt) + 0.2 * drag.velocity
            drag.lastY = event.clientY
            drag.lastTime = event.timeStamp
            const { full } = openSheetHeights(window.innerHeight)
            setDragSize({
              height: Math.min(full, Math.max(drag.collapsedHeight, drag.startHeight - dy)),
              collapsed: drag.collapsedHeight,
            })
          }}
          onPointerUp={(event) => {
            const drag = dragRef.current
            dragRef.current = null
            if (!drag?.moved || drag.pointerId !== event.pointerId) return
            suppressClickRef.current = true
            // Held still before letting go: no flick.
            const velocity = event.timeStamp - drag.lastTime > 100 ? 0 : drag.velocity
            const heights = { collapsed: drag.collapsedHeight, ...openSheetHeights(window.innerHeight) }
            const height = Math.min(heights.full, Math.max(drag.collapsedHeight, drag.startHeight - (event.clientY - drag.startY)))
            setSheetSnap(settleSheet(height, velocity, heights))
            setDragSize(null)
          }}
          onPointerCancel={() => {
            dragRef.current = null
            setDragSize(null)
          }}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false
              return
            }
            setSheetSnap(sheetSnap === 'collapsed' ? 'half' : 'collapsed')
          }}
          aria-label={sheetSnap === 'collapsed' ? 'Open the chat' : 'Close the chat'}
        >
          <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-600" />
        </button>

        {/* Logo row (visible when not collapsed) */}
        <div
          className={cn(
            'relative z-30 flex min-w-0 items-center gap-2 px-4 pb-2',
            sidePanel ? 'pt-3' : sheetOpen ? '' : 'hidden'
          )}
        >
          <div className="min-w-0 flex-1">
            <Logo compact />
          </div>
          <HeaderActions />
        </div>

        {/* Collapsed: one line about the route on the map, which opens the sheet */}
        {!sheetOpen && currentRoute && (
          <button
            type="button"
            onClick={() => setSheetSnap('half')}
            className="mx-4 mb-2 flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3 py-2 text-left shadow-sm dark:border-stone-700 dark:bg-stone-800"
          >
            <span className="text-base font-semibold text-stone-900 dark:text-stone-50">
              {formatDistance(currentRoute.distance_miles, units)}
            </span>
            <span className="min-w-0 flex-1 truncate text-xs text-stone-500 dark:text-stone-400">
              {isUpdatingRoute
                ? loadingPipelineDetail || 'Updating the route…'
                : `${formatDuration(currentRoute.estimated_minutes)}${routeAlternatives.length > 1 ? ` · ${routeAlternatives.length} options` : ''} · details`}
            </span>
            <ChevronUp className="h-4 w-4 shrink-0 text-stone-400" aria-hidden />
          </button>
        )}

        {/* Open: the chat scrolls, and the route card stays in view below it, as on desktop */}
        {sheetOpen && (
          <>
            <div className="min-h-0 flex-1 overflow-y-auto">
              <ChatThread coverage={coverage} />
            </div>
            {routeCard && (
              <div className="max-h-[45%] shrink-0 overflow-y-auto border-t border-stone-200 px-4 py-2 dark:border-stone-800">
                {routeCard}
              </div>
            )}
          </>
        )}

        {/* Prompt input always visible */}
        {sheetOpen && <AppliedPreferences />}
        <PromptInput />
      </div>
    </div>
  )
}
