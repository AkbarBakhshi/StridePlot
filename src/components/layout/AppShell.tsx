'use client'

import { useState, useRef, useCallback, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { fetchSharedRoute } from '@/lib/api'
import { enableChatHistory, useAppStore } from '@/lib/store'
import { useChatHistoryStore } from '@/lib/chat-history-store'
import { useProfileStore } from '@/lib/profile-store'
import { useIsDesktop } from '@/hooks/useIsDesktop'
import { Logo } from '@/components/shared/Logo'
import { ChatThread } from '@/components/chat/ChatThread'
import { PromptInput } from '@/components/chat/PromptInput'
import { AppliedPreferences } from '@/components/route/AppliedPreferences'
import { RouteCard } from '@/components/route/RouteCard'
import { HeaderActions } from '@/components/layout/HeaderActions'
import { MapControls } from '@/components/map/MapControls'
import { mapStyleUrl } from '@/lib/mapbox'
import { useTheme } from 'next-themes'
import type { Map as MapLibreMap } from 'maplibre-gl'
import { cn } from '@/lib/utils'

// Dynamically import the map to avoid SSR issues
const RouteMap = dynamic(
  () => import('@/components/map/RouteMap').then((m) => m.RouteMap),
  { ssr: false }
)

type SheetSnap = 'collapsed' | 'half' | 'full'

/** Collapsed, the sheet is as tall as its handle and prompt box, so neither is cut off. */
const SHEET_HEIGHTS: Record<Exclude<SheetSnap, 'collapsed'>, string> = { half: '50dvh', full: '85dvh' }
const MAP_PADDING = 60
/** Room the collapsed sheet takes at the bottom of the map. */
const COLLAPSED_SHEET_PX = 120

export function AppShell({ coverage }: { coverage?: string }) {
  const currentRoute = useAppStore((s) => s.currentRoute)
  const routeAlternatives = useAppStore((s) => s.routeAlternatives)
  const selectRoute = useAppStore((s) => s.selectRoute)
  const loadSharedRoute = useAppStore((s) => s.loadSharedRoute)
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
  const mapRef = useRef<MapLibreMap | null>(null)
  const sharedRouteLoadedRef = useRef(false)
  const { resolvedTheme } = useTheme()
  // Null until the viewport is known; only one layout (and one map) is ever mounted.
  const isDesktop = useIsDesktop()
  const mounted = isDesktop !== null
  const isDark = mounted && resolvedTheme === 'dark'
  const mapStyleSource = mapStyleUrl(isDark)

  const showCenteredPrompt = mounted && !hasMessages && !currentRoute

  useEffect(() => {
    void (async () => {
      await Promise.all([
        useAppStore.persist.rehydrate(),
        useProfileStore.persist.rehydrate(),
        useChatHistoryStore.persist.rehydrate(),
      ])
      enableChatHistory()
    })()
  }, [])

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
      .then((route) => {
        loadSharedRoute(route)
      })
      .catch((error) => {
        console.error('[shared-route]', error)
      })
  }, [loadSharedRoute, mounted])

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

  // The mobile sheet covers the bottom of the map; keep routes clear of it when framing them.
  const sheetInset = isDesktop
    ? 0
    : sheetSnap === 'collapsed' || typeof window === 'undefined'
      ? COLLAPSED_SHEET_PX
      : Math.round(window.innerHeight * 0.5)

  const handleRecenter = useCallback(() => {
    if (!mapRef.current || !currentRoute) return
    mapRef.current.fitBounds(
      [
        [currentRoute.bbox[0], currentRoute.bbox[1]],
        [currentRoute.bbox[2], currentRoute.bbox[3]],
      ],
      {
        padding: { top: MAP_PADDING, left: MAP_PADDING, right: MAP_PADDING, bottom: MAP_PADDING + sheetInset },
        duration: 600,
      }
    )
  }, [currentRoute, sheetInset])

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
        {/* Sidebar */}
        <div className="flex w-[40%] min-w-96 max-w-160 flex-col border-r border-stone-200 bg-stone-50 dark:border-stone-800 dark:bg-stone-900">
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

        {/* Map */}
        <div className="relative flex-1">{map}</div>
      </div>
    )
  }

  return (
    <div className="flex h-dvh w-screen flex-col overflow-hidden">
      {/* Full-screen map */}
      <div className="absolute inset-0">{map}</div>

      {/* Bottom sheet */}
      <div
        className="absolute bottom-0 left-0 right-0 z-20 flex flex-col rounded-t-3xl border-t border-stone-200 bg-white/95 backdrop-blur-xl shadow-2xl transition-all duration-300 ease-out dark:border-stone-700 dark:bg-stone-900/95"
        style={sheetSnap === 'collapsed' ? undefined : { height: SHEET_HEIGHTS[sheetSnap] }}
      >
        {/* Drag handle */}
        <button
          className="flex w-full flex-col items-center pb-2 pt-3"
          onClick={() =>
            setSheetSnap(sheetSnap === 'collapsed' ? 'half' : sheetSnap === 'half' ? 'full' : 'collapsed')
          }
          aria-label={`${sheetSnap === 'collapsed' ? 'Expand' : 'Collapse'} bottom sheet`}
        >
          <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-600" />
        </button>

        {/* Logo row (visible when not collapsed) */}
        <div className={cn('relative z-30 flex min-w-0 items-center gap-2 px-4 pb-2', sheetSnap === 'collapsed' && 'hidden')}>
          <div className="min-w-0 flex-1">
            <Logo />
          </div>
          <HeaderActions />
        </div>

        {/* Chat + route card when expanded */}
        {sheetSnap !== 'collapsed' && (
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-y-auto">
              {routeCard && <div className="px-4 pb-3 overflow-y-auto">{routeCard}</div>}
              <ChatThread coverage={coverage} />
            </div>
          </div>
        )}

        {/* Prompt input always visible */}
        {sheetSnap !== 'collapsed' && <AppliedPreferences />}
        <PromptInput />
      </div>
    </div>
  )
}
