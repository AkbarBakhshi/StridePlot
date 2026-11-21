/**
 * Starts the MCP server the way Claude does (a child process over stdio) and calls every
 * tool, resource and prompt once. Needs the app running (`npm run dev`) for plan_run.
 *
 *   npm run mcp:smoke
 *   npm run mcp:smoke -- "3 mile loop from Fishers Municipal Center on quiet streets"
 */
import os from 'node:os'
import { Client } from '@modelcontextprotocol/client'
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio'

const request = process.argv[2] ?? '4 mile loop from Carmel Arts and Design District, mostly trails, with a water fountain'

const client = new Client({ name: 'runner-route-smoke-test', version: '0.1.0' })
await client.connect(
  new StdioClientTransport({
    command: process.execPath,
    args: ['--experimental-strip-types', '--no-warnings', 'mcp/server.mts'],
    stderr: 'inherit',
  })
)

const section = (title: string) => console.log(`\n=== ${title}`)
const textOf = (result: { content?: Array<{ type: string; text?: string }> }) =>
  (result.content ?? []).map((block) => (block.type === 'text' ? block.text : `[${block.type}]`)).join('\n')

section('tools/list')
for (const tool of (await client.listTools()).tools) console.log(`${tool.name}: ${tool.description?.slice(0, 80)}…`)

section('prompts/list')
for (const prompt of (await client.listPrompts()).prompts) console.log(`${prompt.name}: ${prompt.description}`)

section(`tools/call plan_run "${request}"`)
const started = Date.now()
const planned = await client.callTool({ name: 'plan_run', arguments: { request } })
console.log(textOf(planned))
console.log(`(${((Date.now() - started) / 1000).toFixed(1)} s${planned.isError ? ', isError' : ''})`)
const routeId = textOf(planned).match(/route_id: (run-\d+)/)?.[1]
if (!routeId) throw new Error('plan_run returned no route_id')

section(`tools/call get_route_details ${routeId}`)
console.log(textOf(await client.callTool({ name: 'get_route_details', arguments: { route_id: routeId } })))

section('tools/call plan_run follow-up "make it a mile longer"')
console.log(textOf(await client.callTool({ name: 'plan_run', arguments: { request: 'make it a mile longer', follow_up_of: routeId } })))

section(`tools/call export_gpx ${routeId}`)
console.log(textOf(await client.callTool({ name: 'export_gpx', arguments: { route_id: routeId, directory: os.tmpdir() } })))

section('errors the model can recover from')
const missing = await client.callTool({ name: 'get_route_details', arguments: { route_id: 'run-999' } })
console.log(`get_route_details run-999 → isError=${missing.isError}: ${textOf(missing)}`)
const noStart = await client.callTool({ name: 'plan_run', arguments: { request: 'an easy 5k' } })
console.log(`plan_run "an easy 5k" → isError=${noStart.isError}: ${textOf(noStart)}`)

section('resources/list + resources/read')
const { resources } = await client.listResources()
console.log(resources.map((r) => `${r.uri}  ${r.title ?? ''}`).join('\n'))
const gpx = await client.readResource({ uri: `runner-route://routes/${routeId}.gpx` })
const first = gpx.contents[0]
console.log(`${first.uri}: ${'text' in first ? `${first.text.length} chars of GPX, starts ${JSON.stringify(first.text.slice(0, 38))}` : 'binary'}`)

section('prompts/get long-run')
const prompt = await client.getPrompt({ name: 'long-run', arguments: { distance: '14 miles', start: 'Zionsville Town Hall' } })
for (const message of prompt.messages) console.log(`${message.role}: ${message.content.type === 'text' ? message.content.text : ''}`)

await client.close()
