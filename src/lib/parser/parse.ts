import Anthropic from '@anthropic-ai/sdk'
import type { ParsedRouteRequest, ParsePromptRequest, ParsePromptResponse } from '@/lib/types'
import { ROUTE_PARSER_SYSTEM_PROMPT } from './system-prompt'
import { EXTRACT_ROUTE_PARAMS_TOOL } from './tool-definition'

const client = new Anthropic()

export async function parseRunningPrompt(req: ParsePromptRequest): Promise<ParsePromptResponse> {
  const messages: Anthropic.MessageParam[] = []

  if (req.conversation_history && req.conversation_history.length > 0) {
    for (const turn of req.conversation_history) {
      const text =
        typeof turn.content === 'string' ? turn.content : turn.content != null ? String(turn.content) : ''
      messages.push({ role: turn.role, content: text })
    }
  }

  let userContent = req.prompt
  if (req.user_location) {
    userContent += `\n\n[User's current location: ${req.user_location.lat.toFixed(5)}, ${req.user_location.lng.toFixed(5)}]`
  }
  messages.push({ role: 'user', content: userContent })

  const response = await client.messages.create({
    model: 'claude-haiku-4-5-20251001',
    max_tokens: 1024,
    temperature: 0,
    system: ROUTE_PARSER_SYSTEM_PROMPT,
    tools: [EXTRACT_ROUTE_PARAMS_TOOL],
    tool_choice: { type: 'tool', name: 'extract_route_params' },
    messages,
  });

  const toolUse = response.content.find((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use')
  if (!toolUse) {
    throw new Error('Claude did not call extract_route_params')
  }

  const input = toolUse.input as ParsedRouteRequest & { interpretation: string; is_route_request?: boolean }
  const { interpretation, is_route_request, ...parsed } = input

  return { parsed: parsed as ParsedRouteRequest, interpretation, is_route_request: is_route_request !== false }
}
