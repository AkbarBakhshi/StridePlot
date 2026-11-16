/**
 * How much room the parser's strict tool schema has before the API refuses to compile it
 * ("compiled grammar is too large"). Adds dummy required number fields — the kind new
 * fields should be (see the comment in tool-definition.ts) — until the schema is rejected,
 * and reports how many fit.
 *
 *   npm run check-parser-schema
 *
 * Needs ANTHROPIC_API_KEY (read from .env.local). Each probe is one short Haiku call.
 */
import Anthropic from '@anthropic-ai/sdk'
import { EXTRACT_ROUTE_PARAMS_TOOL } from '../src/lib/parser/tool-definition.ts'

const MAX_EXTRA = 24
const client = new Anthropic()

function withExtraFields(count: number): Anthropic.Tool {
  const schema = structuredClone(EXTRACT_ROUTE_PARAMS_TOOL.input_schema) as {
    properties: Record<string, unknown>
    required: string[]
  }
  for (let i = 0; i < count; i++) {
    schema.properties[`probe_${i}`] = { type: 'number' }
    schema.required.push(`probe_${i}`)
  }
  return { ...EXTRACT_ROUTE_PARAMS_TOOL, input_schema: schema as Anthropic.Tool['input_schema'] }
}

async function compiles(count: number): Promise<boolean> {
  const tool = withExtraFields(count)
  try {
    await client.messages.create({
      model: 'claude-haiku-5-5',
      max_tokens: 16,
      tools: [tool],
      tool_choice: { type: 'tool', name: tool.name },
      messages: [{ role: 'user', content: '5 mile loop' }],
    })
    return true
  } catch (error) {
    if (error instanceof Anthropic.BadRequestError && /grammar|schema|too large|complex/i.test(error.message)) return false
    throw error
  }
}

if (!(await compiles(0))) {
  console.error('The schema as it stands is rejected by the API.')
  process.exit(1)
}
let fits = 0
let fails = MAX_EXTRA + 1
if (await compiles(MAX_EXTRA)) {
  console.log(`At least ${MAX_EXTRA} more number fields fit.`)
  process.exit(0)
}
while (fails - fits > 1) {
  const mid = Math.floor((fits + fails) / 2)
  if (await compiles(mid)) fits = mid
  else fails = mid
}
console.log(`${fits} more number field${fits === 1 ? '' : 's'} fit before the grammar is too large.`)
if (fits < 2) process.exit(1)
