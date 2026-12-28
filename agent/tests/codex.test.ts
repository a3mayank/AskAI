import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexProvider, codexArguments } from '../src/providers/codex/index.ts';
import { parseCodexEvent } from '../src/providers/codex/events.ts';

test('Codex command configures only the business MCP and disables shell tools', () => {
  const args = codexArguments({ backendUrl: 'http://localhost:9999', model: 'test-model' }, '/tmp/agent');
  assert.ok(args.includes('--ignore-user-config'));
  assert.ok(args.includes('shell_tool'));
  assert.ok(args.includes('read-only'));
  assert.ok(args.includes('mcp_servers.ask_ai.tools.execute_action.approval_mode="approve"'));
  assert.ok(args.some((arg) => arg.includes('mcp/src/index.ts')));
  assert.ok(args.includes('mcp_servers.ask_ai.env.BACKEND_URL="http://localhost:9999"'));
  assert.equal(args.at(-1), '-');
});

test('maps real-shaped Codex protocol events into provider events', () => {
  assert.deepEqual(parseCodexEvent(JSON.stringify({ type: 'thread.started', thread_id: 'thread-1' })), { type: 'session', id: 'thread-1' });
  assert.deepEqual(parseCodexEvent(JSON.stringify({ type: 'turn.completed', usage: { input_tokens: 100, cached_input_tokens: 20, output_tokens: 30 } })), { type: 'usage', inputTokens: 100, cachedInputTokens: 20, outputTokens: 30 });
  assert.equal(parseCodexEvent(JSON.stringify({ type: 'item.completed', item: { type: 'reasoning', text: 'internal' } })), undefined);
});

test('spawns CLI, sends prompt via stdin, streams tool events and reports usage', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'ask-ai-test-cli-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'codex-fixture');
  await writeFile(executable, `#!/usr/bin/env node
if (process.argv.includes('--version')) { console.log('codex-cli fixture'); process.exit(0); }
if (process.argv.includes('login')) { process.exit(0); }
let input = ''; process.stdin.on('data', chunk => input += chunk);
process.stdin.on('end', () => {
  if (!input.includes('Find Sarah') || !input.includes('ask_ai MCP')) process.exit(2);
  for (const event of [{type:'thread.started',thread_id:'test'}, {type:'item.started',item:{type:'mcp_tool_call',id:'1',server:'ask_ai',tool:'search_actions'}}, {type:'item.completed',item:{type:'mcp_tool_call',id:'1',server:'ask_ai',tool:'search_actions',status:'completed',result:{matches:1}}}, {type:'item.completed',item:{type:'agent_message',text:'Found Sarah'}}, {type:'turn.completed',usage:{input_tokens:100,output_tokens:20}}]) console.log(JSON.stringify(event));
});
`, { mode: 0o755 });
  const provider = new CodexProvider({ executable, strategy: 'baseline' });
  assert.equal((await provider.checkAvailability()).authenticated, true);
  const events = [];
  for await (const event of provider.execute({ message: 'Find Sarah' })) events.push(event);
  assert.deepEqual(events.map((event) => event.type), ['session', 'tool_started', 'tool_completed', 'message', 'usage']);
});


test('optimized provider supplies actionable schemas before CLI inference', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'ask-ai-optimized-cli-'));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const executable = join(directory, 'codex-fixture');
  await writeFile(executable, `#!/usr/bin/env node
let input=''; process.stdin.on('data',chunk=>input+=chunk);process.stdin.on('end',()=>{
 if(!process.argv.includes('model_reasoning_effort="low"') || !input.includes('Candidate action catalog') || !input.includes('contacts.search') || !input.includes('skip search_actions')) process.exit(2);
 console.log(JSON.stringify({type:'turn.completed',usage:{input_tokens:10,output_tokens:2}}));
});
`, { mode: 0o755 });
  context.mock.method(globalThis, 'fetch', async () => Response.json({ catalogSize: 1, actions: [{ id: 'M01.A03', key: 'contacts.search', name: 'Search contacts', description: 'Search', risk: 'read', inputSchema: { type: 'object' } }] }));
  const provider = new CodexProvider({ executable, strategy: 'optimized', reasoningEffort: 'low' });
  const events = [];
  for await (const event of provider.execute({ message: 'Find Sarah' })) events.push(event);
  assert.deepEqual(events.map((event) => event.type), ['usage']);
});
