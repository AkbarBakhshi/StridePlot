import type { ValhallaPedestrianCostingOptions } from './types'

interface SurfacePrefs {
  prefer?: string[]
  acceptable?: string[]
  avoid?: string[]
  preferred?: string[] // Alternate field name from some parser outputs
}

interface CostingContext {
  surface_preferences?: SurfacePrefs
  elevation_preference?: string
  lighting_required?: boolean
  time_of_day?: string | null
}

/**
 * Build Valhalla pedestrian costing options from the user's parsed preferences.
 *
 * The strategy:
 * - Lower factors for preferred surfaces (make them "cheaper" to route through)
 * - Higher factors for avoided surfaces (make them "expensive")
 * - Running speed instead of walking speed
 */
export function buildCostingOptions(context: CostingContext): ValhallaPedestrianCostingOptions {
  const options: ValhallaPedestrianCostingOptions = {
    // Base running config
    walking_speed: 9.0, // ~9 km/h ≈ 10:40 min/mile (relaxed running pace)
    use_ferry: 0,
    shortest: false,
    // Strongly discourage private-access spurs and service-like connectors.
    driveway_factor: 25.0,
    alley_factor: 6.0,
  }

  const prefs = context.surface_preferences
  const prefer = prefs?.prefer ?? prefs?.preferred ?? []
  const avoid = prefs?.avoid ?? []

  // --- Surface factor tuning ---

  // Trail / path preferences
  if (
    prefer.includes('trail') ||
    prefer.includes('path') ||
    prefer.includes('unpaved')
  ) {
    options.walkway_factor = 0.3 // Strongly prefer dedicated walkways
    options.max_hiking_difficulty = 3 // Allow moderate trails
    options.sidewalk_factor = 0.8 // Sidewalks OK but not preferred
  }
  // Sidewalk / greenway preferences
  else if (prefer.includes('sidewalk') || prefer.includes('greenway')) {
    options.walkway_factor = 0.4 // Prefer walkways
    options.sidewalk_factor = 0.5 // Strongly prefer sidewalked roads
    options.max_hiking_difficulty = 1 // Stick to easy paths
  }
  // Residential / quiet road preferences
  else if (
    prefer.includes('residential_quiet') ||
    prefer.includes('residential')
  ) {
    options.walkway_factor = 0.6
    options.sidewalk_factor = 0.6
    options.use_living_streets = 0.9 // These are quiet residential streets
    options.max_hiking_difficulty = 1
  }
  // No specific preference (default runner-friendly)
  else {
    options.walkway_factor = 0.5
    options.sidewalk_factor = 0.7
    options.use_living_streets = 0.7
    options.max_hiking_difficulty = 2
  }

  // If avoiding highways/primary roads, lower walkway/sidewalk factors to make
  // alternatives much cheaper (Valhalla pedestrian has no direct highway-avoid param)
  if (avoid.includes('highway') || avoid.includes('primary_road')) {
    options.walkway_factor = Math.min(options.walkway_factor ?? 0.5, 0.3)
    options.sidewalk_factor = Math.min(options.sidewalk_factor ?? 0.7, 0.5)
  }

  // --- Lighting ---
  if (
    context.lighting_required ||
    context.time_of_day === 'evening' ||
    context.time_of_day === 'night'
  ) {
    options.use_lit = 1.0 // Strongly prefer lit streets
  }

  return options
}

/**
 * Pre-built costing profiles for common scenarios.
 */
export const COSTING_PROFILES = {
  trail_runner: {
    walking_speed: 9.0,
    walkway_factor: 0.3,
    sidewalk_factor: 0.8,
    use_living_streets: 0.5,
    use_ferry: 0,
    max_hiking_difficulty: 4,
    use_lit: 0,
    shortest: false,
  },

  road_runner: {
    walking_speed: 10.0,
    walkway_factor: 0.5,
    sidewalk_factor: 0.4,
    use_living_streets: 0.8,
    use_ferry: 0,
    max_hiking_difficulty: 1,
    use_lit: 0,
    shortest: false,
  },

  evening_runner: {
    walking_speed: 9.0,
    walkway_factor: 0.5,
    sidewalk_factor: 0.5,
    use_living_streets: 0.7,
    use_ferry: 0,
    max_hiking_difficulty: 1,
    use_lit: 1.0,
    shortest: false,
  },

  casual_jogger: {
    walking_speed: 7.5,
    walkway_factor: 0.4,
    sidewalk_factor: 0.5,
    use_living_streets: 0.8,
    use_ferry: 0,
    max_hiking_difficulty: 1,
    use_lit: 0,
    shortest: false,
  },
} as const
