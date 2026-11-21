import type Anthropic from '@anthropic-ai/sdk'

export const EXTRACT_ROUTE_PARAMS_TOOL: Anthropic.Tool = {
  name: 'extract_route_params',
  description:
    'Extract structured running route parameters from the user\'s natural-language prompt. Call this with every user request.',
  strict: true,
  input_schema: {
    type: 'object' as const,
    additionalProperties: false,
    properties: {
      start_location: {
        type: 'object',
        description: 'Where the run starts',
        additionalProperties: false,
        properties: {
          type: {
            type: 'string',
            enum: ['current', 'home', 'address', 'named_place'],
            description: '"home" = the runner\'s own home ("from my house", "from home"), "current" = user\'s current location, "address" = specific address/intersection, "named_place" = park/landmark/neighborhood name',
          },
          address: {
            type: 'string',
            description: 'Street address or intersection when type is "address"; otherwise empty string',
          },
          place_name: {
            type: 'string',
            description: 'Name of a park, landmark, or neighborhood when type is "named_place"; otherwise empty string',
          },
        },
        required: ['type', 'address', 'place_name'],
      },
      distance: {
        type: 'object',
        description: 'Desired run distance',
        additionalProperties: false,
        properties: {
          target_miles: {
            type: 'number',
            description: 'Exact target distance in miles; 0 when not given',
          },
          min_miles: {
            type: 'number',
            description: 'Minimum acceptable distance in miles (use with max_miles for a range); 0 when not given',
          },
          max_miles: {
            type: 'number',
            description: 'Maximum acceptable distance in miles; 0 when not given',
          },
        },
        required: ['target_miles', 'min_miles', 'max_miles'],
      },
      surface_preferences: {
        type: 'object',
        description: 'Surface type preferences',
        additionalProperties: false,
        properties: {
          preferred: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['trail', 'greenway', 'sidewalk', 'residential', 'residential_quiet', 'primary_road', 'highway', 'any'],
            },
            description: 'Surface types the runner prefers',
          },
          avoid: {
            type: 'array',
            items: {
              type: 'string',
              enum: ['trail', 'greenway', 'sidewalk', 'residential', 'residential_quiet', 'primary_road', 'highway'],
            },
            description: 'Surface types the runner wants to avoid',
          },
        },
        required: ['preferred', 'avoid'],
      },
      constraints: {
        type: 'object',
        description: 'Route shape and place constraints',
        additionalProperties: false,
        properties: {
          include_places: {
            type: 'array',
            items: { type: 'string' },
            description: 'Named places the route should pass through or near',
          },
          avoid_places: {
            type: 'array',
            items: { type: 'string' },
            description: 'Named places or neighborhoods to avoid',
          },
          avoid_roads: {
            type: 'array',
            items: { type: 'string' },
            description: 'Specific roads or highways to avoid (e.g. "Highway 32", "US-421")',
          },
          stay_near: {
            type: 'array',
            items: { type: 'string' },
            description: 'Linear features or areas to stay close to (e.g. "Monon Trail", "White River")',
          },
          loop: {
            type: 'boolean',
            description: 'Route should end at the start point',
          },
          out_and_back: {
            type: 'boolean',
            description: 'Route goes out and retraces steps back',
          },
          point_to_point: {
            type: 'boolean',
            description: 'Route ends at a different location from the start',
          },
        },
        required: ['include_places', 'avoid_places', 'avoid_roads', 'stay_near', 'loop', 'out_and_back', 'point_to_point'],
      },
      elevation_preference: {
        type: 'string',
        enum: ['flat', 'hilly', 'mixed', 'none'],
        description: 'Elevation profile preference; "none" if not specified',
      },
      time_of_day: {
        type: 'string',
        enum: ['morning', 'afternoon', 'evening', 'night', 'none'],
        description: 'Time of day for the run; "none" if not specified',
      },
      runner_needs: {
        type: 'object',
        description: 'Runner-specific needs beyond route shape and surface',
        additionalProperties: false,
        properties: {
          minimize_stops: {
            type: 'boolean',
            description: 'true when the runner wants few traffic lights or road crossings (tempo run, intervals, "no stopping", "uninterrupted")',
          },
          uninterrupted_miles: {
            type: 'number',
            description: 'Length in miles of a stretch with no crossings the runner needs (e.g. "a 1-mile stretch for intervals" → 1), else 0',
          },
          water: { type: 'boolean', description: 'true when the runner wants drinking water / fountains along the route' },
          restroom: { type: 'boolean', description: 'true when the runner wants restrooms along the route' },
          restroom_stops: {
            type: 'number',
            description: 'How many restroom stops the runner wants when they give a number ("two bathroom stops" → 2), else 0',
          },
          water_stops: {
            type: 'number',
            description: 'How many water stops the runner wants when they give a number ("water twice" → 2), else 0',
          },
          restroom_within_miles: {
            type: 'number',
            description: 'Mile by which the runner wants a restroom ("bathroom in the first 3 miles" → 3, "early on" → 2), else 0',
          },
          max_miles_between_water: {
            type: 'number',
            description: 'Maximum miles between water stops if stated ("water every 3 miles" → 3), else 0',
          },
          prefer_shade: { type: 'boolean', description: 'true when the runner wants shade / tree cover, or says it is hot' },
          prefer_new: {
            type: 'boolean',
            description: 'true when the runner wants streets they have not run before ("somewhere new", "mix it up")',
          },
          prefer_lit: {
            type: 'boolean',
            description: 'true when the runner wants lit streets ("well-lit", "streetlights", "safe in the dark")',
          },
        },
        required: [
          'minimize_stops',
          'uninterrupted_miles',
          'water',
          'restroom',
          'restroom_stops',
          'water_stops',
          'restroom_within_miles',
          'max_miles_between_water',
          'prefer_shade',
          'prefer_new',
          'prefer_lit',
        ],
      },
      // Every field is required and has a plain type, with 0, -1, '', "none" or empty lists
      // meaning "not given": nullable unions and optional properties are what make the strict
      // grammar large. `npm run check-parser-schema` reports how much room is left.
      duration_minutes: {
        type: 'number',
        description: 'How long the runner wants to run, in minutes ("45 minute run" → 45, "an hour" → 60). 0 when they gave a distance or no length at all. Do not also invent a distance.',
      },
      pace_minutes_per_mile: {
        type: 'number',
        description: 'A pace the runner states in this message, in minutes per mile as a decimal ("9:30 per mile" → 9.5, "5:30 per km" → 8.85). 0 when none was stated.',
      },
      run_day_offset: {
        type: 'number',
        description: 'Days from today the run is for, worked out from the [Now: …] block: "today" → 0, "tomorrow" → 1, "Saturday" → days until the next Saturday. -1 when no day was given.',
      },
      run_hour: {
        type: 'number',
        description: 'Start hour in 24-hour local time when the runner gives a clock time ("6am" → 6, "5:30 pm" → 17). -1 when no clock time was given.',
      },
      end_location: {
        type: 'string',
        description: 'For a run that ends somewhere other than the start ("run from A to B"): the destination B as an address or place name. Empty string for loops and out-and-backs.',
      },
      remember_preferences: {
        type: 'object',
        additionalProperties: false,
        properties: {
          avoid_roads: { type: 'array', items: { type: 'string' } },
          avoid_surfaces: {
            type: 'array',
            items: { type: 'string', enum: ['trail', 'greenway', 'sidewalk', 'residential', 'residential_quiet', 'primary_road', 'highway'] },
          },
          preferred_surfaces: {
            type: 'array',
            items: { type: 'string', enum: ['trail', 'greenway', 'sidewalk', 'residential', 'residential_quiet', 'primary_road', 'highway'] },
          },
          forget: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Remembered roads or surfaces the runner wants dropped for good. Never for "this time" / "today" / "just this once" — those go in skip_remembered.',
          },
        },
        required: ['avoid_roads', 'avoid_surfaces', 'preferred_surfaces', 'forget'],
        description: 'Filled only when the runner states a lasting preference ("never", "always", "from now on", "I hate X", "stop avoiding X"); otherwise every list is empty',
      },
      skip_remembered: {
        type: 'array',
        items: { type: 'string' },
        description: 'Remembered roads or surfaces the runner overrides for this run only ("116th is fine today"); otherwise []',
      },
      is_route_request: {
        type: 'boolean',
        description: 'true if the user is asking for a new or modified route. false if the user is asking a question, giving feedback, or having a conversation that does not require generating a route.',
      },
      wants_different_route: {
        type: 'boolean',
        description: 'true when the user wants another/different route option without changing what they asked for (e.g. "show me a different one", "try another way"). false otherwise.',
      },
      interpretation: {
        type: 'string',
        description: 'When is_route_request is true: a one-sentence plain-English summary of what you understood the runner to want (e.g. "A 6-mile trail loop near downtown"). When is_route_request is false: a helpful, complete answer to the user\'s question or a friendly acknowledgement.',
      },
    },
    required: [
      'is_route_request',
      'wants_different_route',
      'start_location',
      'distance',
      'surface_preferences',
      'constraints',
      'elevation_preference',
      'time_of_day',
      'runner_needs',
      'duration_minutes',
      'pace_minutes_per_mile',
      'run_day_offset',
      'run_hour',
      'end_location',
      'remember_preferences',
      'skip_remembered',
      'interpretation',
    ],
  },
}
