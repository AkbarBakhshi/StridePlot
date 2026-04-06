'use client'

import { useState, useRef, useCallback, useSyncExternalStore, useEffect } from 'react'
import dynamic from 'next/dynamic'
import { fetchSharedRoute } from '@/lib/api'
import { useAppStore } from '@/lib/store'
import { Logo } from '@/components/shared/Logo'
import { ChatThread } from '@/components/chat/ChatThread'
import { PromptInput } from '@/components/chat/PromptInput'
import { RouteCard } from '@/components/route/RouteCard'
import { MapControls } from '@/components/map/MapControls'
import type { MapStyle } from '@/lib/mapbox'
import { MAP_STYLES } from '@/lib/mapbox'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from 'next-themes'
import { Button } from '@/components/ui/button'
import type mapboxgl from 'mapbox-gl'
import { cn } from '@/lib/utils'

// Dynamically import the map to avoid SSR issues
const RouteMap = dynamic(
  () => import('@/components/map/RouteMap').then((m) => m.RouteMap),
  { ssr: false }
)

export function AppShell() {
  const currentRoute = useAppStore((s) => s.currentRoute)
  const routeAlternatives = useAppStore((s) => s.routeAlternatives)
  const selectRoute = useAppStore((s) => s.selectRoute)
  const loadSharedRoute = useAppStore((s) => s.loadSharedRoute)
  const defaultPace = useAppStore((s) => s.defaultPace)
  const messageCount = useAppStore((s) => s.messages.length)
  const hasMessages = messageCount > 0
  const [mapStyle, setMapStyle] = useState<MapStyle>('outdoors')
  const [sheetSnap, setSheetSnap] = useState<'collapsed' | 'half' | 'full'>('collapsed')
  const mapRef = useRef<mapboxgl.Map | null>(null)
  const sharedRouteLoadedRef = useRef(false)
  const { theme, setTheme } = useTheme()
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false
  )

  const showCenteredPrompt = mounted && !hasMessages && !currentRoute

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

  const handleMapReady = useCallback((map: mapboxgl.Map) => {
    mapRef.current = map
  }, [])

  const handleRecenter = useCallback(() => {
    if (!mapRef.current || !currentRoute) return
    mapRef.current.fitBounds(
      [
        [currentRoute.bbox[0], currentRoute.bbox[1]],
        [currentRoute.bbox[2], currentRoute.bbox[3]],
      ],
      { padding: 60, duration: 600 }
    )
  }, [currentRoute])

  const sheetHeights: Record<typeof sheetSnap, string> = {
    collapsed: '72px',
    half: '50dvh',
    full: '85dvh',
  }

  return (
    <>
      {/* Desktop layout */}
      <div className="hidden h-screen w-screen overflow-hidden lg:flex">
        {/* Sidebar */}
        <div className="flex w-[40%] min-w-[360px] max-w-[520px] flex-col border-r border-stone-200 bg-stone-50 dark:border-stone-800 dark:bg-stone-900">
          {/* Header */}
          <div className="flex items-center justify-between border-b border-stone-200 px-5 py-4 dark:border-stone-800">
            <Logo />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle dark mode"
              className="h-8 w-8"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>

          {showCenteredPrompt ? (
            <div className="flex flex-1 items-center justify-center px-4 py-8">
              <div className="w-full max-w-md">
                <ChatThread />
                <PromptInput />
              </div>
            </div>
          ) : (
            <>
              {/* Chat thread — scrollable */}
              <div className="flex flex-1 flex-col overflow-hidden">
                <ChatThread />
              </div>

              {/* Route card — appears when route is active, scrollable when expanded */}
              {currentRoute && (
                <div className="max-h-[55vh] overflow-y-auto border-t border-stone-200 px-4 py-3 dark:border-stone-800">
                  <RouteCard
                    route={currentRoute}
                    alternatives={routeAlternatives}
                    selectedRouteId={currentRoute.id}
                    onSelectAlternative={selectRoute}
                    pace={defaultPace}
                  />
                </div>
              )}

              {/* Prompt input — pinned to bottom once conversation starts */}
              <div className="border-t border-stone-200 dark:border-stone-800">
                <PromptInput />
              </div>
            </>
          )}
        </div>

        {/* Map */}
        <div className="relative flex-1">
          <RouteMap
            route={currentRoute}
            mapStyle={MAP_STYLES[mapStyle]}
            onMapReady={handleMapReady}
          />
          <MapControls
            currentStyle={mapStyle}
            onStyleChange={setMapStyle}
            onRecenter={handleRecenter}
            hasRoute={!!currentRoute}
          />
        </div>
      </div>

      {/* Mobile layout */}
      <div className="flex h-dvh w-screen flex-col overflow-hidden lg:hidden">
        {/* Full-screen map */}
        <div className="absolute inset-0">
          <RouteMap
            route={currentRoute}
            mapStyle={MAP_STYLES[mapStyle]}
            onMapReady={handleMapReady}
          />
          <MapControls
            currentStyle={mapStyle}
            onStyleChange={setMapStyle}
            onRecenter={handleRecenter}
            hasRoute={!!currentRoute}
          />
        </div>

        {/* Bottom sheet */}
        <div
          className="absolute bottom-0 left-0 right-0 z-20 flex flex-col rounded-t-3xl border-t border-stone-200 bg-white/95 backdrop-blur-xl shadow-2xl transition-all duration-300 ease-out dark:border-stone-700 dark:bg-stone-900/95"
          style={{ height: sheetHeights[sheetSnap] }}
        >
          {/* Drag handle */}
          <button
            className="flex w-full flex-col items-center pb-2 pt-3"
            onClick={() =>
              setSheetSnap(
                sheetSnap === 'collapsed' ? 'half' : sheetSnap === 'half' ? 'full' : 'collapsed'
              )
            }
            aria-label={`${sheetSnap === 'collapsed' ? 'Expand' : 'Collapse'} bottom sheet`}
          >
            <div className="h-1 w-10 rounded-full bg-stone-300 dark:bg-stone-600" />
          </button>

          {/* Logo row (visible when not collapsed) */}
          <div
            className={cn(
              'flex items-center justify-between px-4 pb-2',
              sheetSnap === 'collapsed' && 'hidden'
            )}
          >
            <Logo />
            <Button
              variant="ghost"
              size="icon"
              onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
              aria-label="Toggle dark mode"
              className="h-8 w-8"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
          </div>

          {/* Chat + route card when expanded */}
          {sheetSnap !== 'collapsed' && (
            <div className="flex flex-1 flex-col overflow-hidden">
              <div className="flex-1 overflow-y-auto">
                {currentRoute && (
                  <div className="px-4 pb-3 overflow-y-auto">
                    <RouteCard
                      route={currentRoute}
                      alternatives={routeAlternatives}
                      selectedRouteId={currentRoute.id}
                      onSelectAlternative={selectRoute}
                      pace={defaultPace}
                    />
                  </div>
                )}
                <ChatThread />
              </div>
            </div>
          )}

          {/* Prompt input always visible */}
          <PromptInput />
        </div>
      </div>
    </>
  )
}
