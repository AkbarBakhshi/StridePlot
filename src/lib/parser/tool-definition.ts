import type Anthropic from '@anthropic-ai/sdk'

export const EXTRACT_ROUTE_PARAMS_TOOL: Anthropic.Tool = {
  name: 'extract_route_params',
  description:
    'Extract structured running route parameters from the user\'s natural-language prompt. Call this with every user request.',
  input_schema: {
    type: 'object' as const,
    properties: {
      start_location: {
        type: 'object',
        description: 'Where the run starts',
        properties: {
          type: {
            type: 'string',
            enum: ['current', 'address', 'named_place'],
            description: '"current" = user\'s current location, "address" = specific address/intersection, "named_place" = park/landmark/neighborhood name',
          },
          address: {
            type: 'string',
            description: 'Street address or intersection (only when type is "address")',
          },
          place_name: {
            type: 'string',
            description: 'Name of a park, landmark, or neighborhood (only when type is "named_place")',
          },
        },
        required: ['type'],
      },
      distance: {
        type: 'object',
        description: 'Desired run distance',
        properties: {
          target_miles: {
            type: 'number',
            description: 'Exact target distance in miles',
          },
          min_miles: {
            type: 'number',
            description: 'Minimum acceptable distance in miles (use with max_miles for a range)',
          },
          max_miles: {
            type: 'number',
            description: 'Maximum acceptable distance in miles',
          },
        },
      },
      surface_preferences: {
        type: 'object',
        description: 'Surface type preferences',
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
        enum: ['flat', 'hilly', 'mixed'],
        description: 'Elevation profile preference (omit if not specified)',
        nullable: true,
      },
      time_of_day: {
        type: 'string',
        enum: ['morning', 'afternoon', 'evening', 'night'],
        description: 'Time of day for the run (omit if not specified)',
        nullable: true,
      },
      notes: {
        type: 'string',
        description: 'Any additional context that doesn\'t fit the other fields',
      },
      is_route_request: {
        type: 'boolean',
        description: 'true if the user is asking for a new or modified route. false if the user is asking a question, giving feedback, or having a conversation that does not require generating a route.',
      },
      interpretation: {
        type: 'string',
        description: 'When is_route_request is true: a one-sentence plain-English summary of what you understood the runner to want (e.g. "A 6-mile trail loop near downtown"). When is_route_request is false: a helpful, complete answer to the user\'s question or a friendly acknowledgement.',
      },
    },
    required: [
      'is_route_request',
      'start_location',
      'distance',
      'surface_preferences',
      'constraints',
      'interpretation',
    ],
  },
}
