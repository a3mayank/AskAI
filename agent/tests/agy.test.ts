import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAgentProvider } from '../src/providers/provider.factory.ts';
import { AgyProvider, agyEvents } from '../src/providers/agy/index.ts';

test('Antigravity is selectable and a missing binary fails without fallback', async () => {
  assert.ok(createAgentProvider('agy') instanceof AgyProvider);
  const cli = new AgyProvider({ executable: '/missing/ask-ai-agy' });
  assert.equal((await cli.checkAvailability()).available, false);
  const events = [];
  for await (const event of cli.execute({ message: 'test', signal: AbortSignal.abort() })) events.push(event);
  assert.equal(events.at(-1)?.type, 'error');
});

test('Antigravity keeps MCP arguments and approval errors attached to the same call', () => {
  const input = { contactId: 'fixture' };
  const step = (state: string, server = 'ask_ai') => JSON.stringify({
    event: 'step_update', step_update: { state, step_index: 3, step_type: 'tool', tool_info: {
      parameters: { ServerName: server, ToolName: 'execute_action', Arguments: { identifier: 'contacts.archive', input } },
      output: '{"code":"CONFIRMATION_REQUIRED"}',
    } },
  });
  const [start] = agyEvents(step('ACTIVE'));
  const [end] = agyEvents(step('ERROR'));
  assert.ok(start?.type === 'tool_started' && end?.type === 'tool_completed');
  assert.equal(start.id, end.id);
  assert.equal(end.status, 'failed');
  assert.deepEqual(end.arguments, { identifier: 'contacts.archive', input });
  assert.deepEqual([...agyEvents(step('DONE','other'))], []);
});

test('Antigravity delivers one final response, usage, and explicit errors', () => {
  const result = { status:'SUCCESS', response:'Saved', usage:{ input_tokens:21, cache_read_tokens:7, output_tokens:3 } };
  assert.deepEqual([...agyEvents(JSON.stringify({event:'result', result}))], [
    { type:'message', text:'Saved' },
    { type:'usage', inputTokens:28, cachedInputTokens:7, outputTokens:3 },
  ]);
  assert.equal([...agyEvents(JSON.stringify({event:'result', result:{status:'ERROR',error:'Offline'}}))][0]?.type,'error');
});
