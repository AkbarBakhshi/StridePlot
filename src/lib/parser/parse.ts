import Anthropic from '@anthropic-ai/sdk'
import type {
  ParsedRouteRequest,
  ParsePromptRequest,
  ParsePromptResponse,
  PreferenceUpdate,
} from '@/lib/types'
import { formatRouteFacts } from '@/lib/route-facts'
import { sameItem } from '@/lib/standing-preferences'
import { ROUTE_PARSER_SYSTEM_PROMPT } from './system-prompt'
import { EXTRACT_ROUTE_PARAMS_TOOL } from './tool-definition'
import { hasPreferenceUpdate, normalizeParsed } from './normalize'

const client = new Anthropic()

/** Older turns are dropped first; the current route state is always sent separately. */
const MAX_HISTORY_TURNS = 20

export async function parseRunningPrompt(req: ParsePromptRequest): Promise<ParsePromptResponse> {
  const messages: Anthropic.MessageParam[] = []

  const history = (req.conversation_history ?? []).slice(-MAX_HISTORY_TURNS)
  // The Messages API requires the conversation to open with a user turn.
  const firstUserIdx = history.findIndex((turn) => turn.role === 'user')
  for (const turn of firstUserIdx === -1 ? [] : history.slice(firstUserIdx)) {
    let text =
      typeof turn.content === 'string' ? turn.content : turn.content != null ? String(turn.content) : ''
    if (turn.role === 'assistant' && turn.route) {
      text += `\n\n[Route shown: ${formatRouteFacts(turn.route)}]`
    }
    messages.push({ role: turn.role, content: text })
  }

  let userContent = req.prompt
  if (req.previous_request) {
    userContent += `\n\n[Previous route parameters: ${JSON.stringify(req.previous_request)}]`
  }
  if (req.current_route) {
    userContent += `\n\n[Route currently on the map: ${formatRouteFacts(req.current_route)}]`
  }
  const standing = req.standing_preferences
  if (
    standing &&
    (standing.avoid_roads.length || standing.avoid_surfaces.length || standing.preferred_surfaces.length)
  ) {
    userContent += `\n\n[Remembered preferences: ${JSON.stringify(standing)}]`
  }
  if (req.now) userContent += `\n\n[Now: ${req.now}]`
  if (req.pace_minutes_per_mile) {
    userContent += `\n\n[Runner's usual pace: ${req.pace_minutes_per_mile.toFixed(2)} min/mile]`
  }
  if (req.units === 'km') userContent += `\n\n[Runner's units: kilometres]`
  if (req.user_location) {
    userContent += `\n\n[User's current location: ${req.user_location.lat.toFixed(5)}, ${req.user_location.lng.toFixed(5)}]`
  }
  messages.push({ role: 'user', content: userContent })

  const response = await client.messages.create({
    model: 'claude-haiku-5-5',
    max_tokens: 1024,
    system: ROUTE_PARSER_SYSTEM_PROMPT,
    tools: [EXTRACT_ROUTE_PARAMS_TOOL],
    tool_choice: { type: 'tool', name: 'extract_route_params' },
    messages,
  })

  const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
  if (!toolUse) {
    throw new Error('Claude did not call extract_route_params')
  }

  const input = toolUse.input as ParsedRouteRequest & {
    interpretation: string
    is_route_request?: boolean
    wants_different_route?: boolean
    remember_preferences?: PreferenceUpdate | null
    skip_remembered?: string[]
  }
  const {
    interpretation,
    is_route_request,
    wants_different_route,
    remember_preferences,
    skip_remembered,
    ...parsed
  } = input

  const skipped = skip_remembered ?? []
  normalizeParsed(parsed)
  const remember = remember_preferences && hasPreferenceUpdate(remember_preferences) ? remember_preferences : null
  return {
    parsed: parsed as ParsedRouteRequest,
    interpretation,
    is_route_request: is_route_request !== false,
    wants_different_route: wants_different_route === true,
    // The model sometimes marks "X is fine this time" as both; a one-time exception must not
    // erase the preference, and the runner can still forget it explicitly.
    remember_preferences: remember
      ? { ...remember, forget: remember.forget.filter((f) => !skipped.some((s) => sameItem(f, s))) }
      : null,
    skip_remembered: skipped,
  }
}
