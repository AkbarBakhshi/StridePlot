import { create } from 'zustand'
import { createJSONStorage, persist } from 'zustand/middleware'
import { addLinesToCells, cellsNear, MAX_FAMILIAR_CELLS, parseGpx, type CellKey } from './run-history'
import { applyPreferenceUpdate, NO_STANDING_PREFERENCES } from './standing-preferences'
import type { LiveRoute, PreferenceUpdate, StandingPreferences } from './types'
import type { DistanceUnit } from './units'

/** A route is ~40 KB stored; this keeps saved routes well inside localStorage. */
const MAX_SAVED_ROUTES = 20

export interface SavedRoute {
  route: LiveRoute
  start_name: string | null
  saved_at: number
}

/**
 * What the app knows about the runner across conversations. Kept apart from the chat
 * session so it survives "new conversation" and isn't re-serialised on every message.
 */
interface ProfileState {
  /** Runs imported from GPX or marked as run, as ~40 m cells (see lib/run-history.ts). */
  runHistory: { runs: number; cells: CellKey[] }
  /** Route ids marked as run, so the same route isn't counted twice. */
  ranRouteIds: string[]
  /** "Never route me on 116th Street" — applied to every request until forgotten. */
  standingPreferences: StandingPreferences
  /** Routes the runner gave a thumbs up, newest first. */
  savedRoutes: SavedRoute[]
  /** The runner's usual pace in minutes per mile; null until they give one. */
  pace: number | null
  /** Where "from home" starts. */
  home: { lat: number; lng: number; name: string } | null
  /** Distances, climbs and paces are shown in this unit; routing works in miles throughout. */
  units: DistanceUnit

  setPace: (pace: number | null) => void
  setUnits: (units: DistanceUnit) => void
  setHome: (home: { lat: number; lng: number; name: string } | null) => void

  importGpxFiles: (files: File[]) => Promise<{ imported: number; skipped: number }>
  markRouteAsRun: (route: LiveRoute) => void
  clearRunHistory: () => void
  updatePreferences: (update: PreferenceUpdate) => void
  forgetPreference: (item: string) => void
  saveRoute: (route: LiveRoute, startName: string | null) => void
  unsaveRoute: (routeId: string) => void
  /** Run-history cells near a start, for a route request. */
  familiarCellsNear: (start: { lat: number; lng: number }, radiusMeters: number) => [number, number][]
}

function routeLines(route: LiveRoute): [number, number][][] {
  return route.geojson.features.flatMap((feature) =>
    feature.geometry.type === 'LineString'
      ? [feature.geometry.coordinates.map(([lng, lat]) => [lat, lng] as [number, number])]
      : []
  )
}

export const useProfileStore = create<ProfileState>()(
  persist(
    (set, get) => {
      const addRuns = (lines: [number, number][][][]) => {
        const cells = new Set(get().runHistory.cells)
        for (const run of lines) {
          if (cells.size >= MAX_FAMILIAR_CELLS) break
          addLinesToCells(run, cells)
        }
        set((s) => ({
          runHistory: { runs: s.runHistory.runs + lines.length, cells: [...cells].slice(0, MAX_FAMILIAR_CELLS) },
        }))
      }

      return {
        runHistory: { runs: 0, cells: [] },
        ranRouteIds: [],
        standingPreferences: NO_STANDING_PREFERENCES,
        savedRoutes: [],
        pace: null,
        home: null,
        units: 'mi',

        setPace: (pace) => set({ pace }),
        setUnits: (units) => set({ units }),
        setHome: (home) => set({ home }),

        importGpxFiles: async (files) => {
          const runs: [number, number][][][] = []
          let skipped = 0
          for (const file of files) {
            const lines = parseGpx(await file.text())
            if (lines.length > 0) runs.push(lines)
            else skipped++
          }
          if (runs.length > 0) addRuns(runs)
          return { imported: runs.length, skipped }
        },

        markRouteAsRun: (route) => {
          if (get().ranRouteIds.includes(route.id)) return
          addRuns([routeLines(route)])
          set((s) => ({ ranRouteIds: [...s.ranRouteIds, route.id].slice(-200) }))
        },

        clearRunHistory: () => set({ runHistory: { runs: 0, cells: [] }, ranRouteIds: [] }),

        updatePreferences: (update) =>
          set((s) => ({ standingPreferences: applyPreferenceUpdate(s.standingPreferences, update) })),

        forgetPreference: (item) =>
          set((s) => ({
            standingPreferences: applyPreferenceUpdate(s.standingPreferences, {
              ...NO_STANDING_PREFERENCES,
              forget: [item],
            }),
          })),

        saveRoute: (route, startName) =>
          set((s) => ({
            savedRoutes: [
              { route, start_name: startName, saved_at: Date.now() },
              ...s.savedRoutes.filter((saved) => saved.route.id !== route.id),
            ].slice(0, MAX_SAVED_ROUTES),
          })),

        unsaveRoute: (routeId) =>
          set((s) => ({ savedRoutes: s.savedRoutes.filter((saved) => saved.route.id !== routeId) })),

        familiarCellsNear: (start, radiusMeters) => cellsNear(get().runHistory.cells, start, radiusMeters),
      }
    },
    {
      name: 'runner-route-profile',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      skipHydration: true,
    }
  )
)
