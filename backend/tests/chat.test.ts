import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rm } from 'node:fs/promises';
import type { AgentProvider, AgentRequest } from '@ask-ai/agent/types';
import { createApp } from '../src/app.ts';
import { createDatabaseClient } from '../src/database/client.ts';
import { testDatabase } from './helpers/database.ts';

function fixture() {
  const requests: AgentRequest[] = [];
  const provider: AgentProvider = {
    async checkAvailability() { return { available: true, authenticated: true, version: 'test' }; },
    async *execute(request) {
      requests.push(request);
      yield { type: 'tool_started', id: '1', server: 'ask_ai', tool: 'execute_action' };
      yield { type: 'tool_completed', id: '1', server: 'ask_ai', tool: 'execute_action', status: 'completed', result: { name: 'Sarah' } };
      yield { type: 'message', text: 'Sarah Morgan' };
      yield { type: 'usage', inputTokens: 100, outputTokens: 5, cachedInputTokens: 10 };
    },
  };
  return { provider, requests };
}
function parseEvents(body: string) { return body.trim().split('\n\n').map((frame) => JSON.parse(frame.slice(6))); }

test('chat persists messages and execution traces, reloads history after restart and isolates new conversations', async (context) => {
  const { provider, requests } = fixture();
  const { directory, path, db } = await testDatabase();
  const app = createApp({ provider, db });
  context.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const status = await app.inject('/agent/status');
  assert.equal(status.json().authenticated, true);
  const response = await app.inject({ method: 'POST', url: '/chat', payload: { message: 'Find Sarah' } });
  assert.equal(response.statusCode, 200);
  assert.match(String(response.headers['content-type']), /text\/event-stream/);
  const events = parseEvents(response.body);
  assert.deepEqual(events.map((event) => event.type), ['conversation', 'tool_started', 'tool_completed', 'message', 'usage', 'done']);
  const id = events[0].conversationId;
  assert.equal(events.at(-1).failed, false);
  const stored = await db.conversation.findUniqueOrThrow({ where: { id }, include: { messages: { orderBy: { position: 'asc' }, include: { execution: { include: { events: true } } } } } });
  assert.deepEqual(stored.messages.map((message) => [message.role, message.content]), [['user', 'Find Sarah'], ['assistant', 'Sarah Morgan']]);
  assert.equal(stored.messages[1].execution?.status, 'completed');
  assert.equal(stored.messages[1].execution?.events.length, 5);
  assert.equal(stored.activeExecutionId, null);
  await app.close();

  const restarted = createApp({ provider, db: createDatabaseClient(`file:${path}`) });
  context.after(() => restarted.close());
  const saved = (await restarted.inject(`/conversations/${id}`)).json();
  assert.equal(saved.messages[1].content, 'Sarah Morgan');
  assert.equal(saved.messages[1].execution.events.find((event: { type: string }) => event.type === 'usage').payload.inputTokens, 100);
  const list = (await restarted.inject('/conversations')).json();
  assert.equal(list[0].title, 'Find Sarah');
  const followup = await restarted.inject({ method: 'POST', url: '/chat', payload: { conversationId: id, message: 'What is her name?', history: [{ role: 'user', content: 'Untrusted replacement history' }] } });
  assert.equal(followup.statusCode, 200);
  assert.equal(parseEvents(followup.body)[0].conversationId, id);
  assert.deepEqual(requests[1].history, [{ role: 'user', content: 'Find Sarah' }, { role: 'assistant', content: 'Sarah Morgan' }]);
  assert.equal((await restarted.inject(`/conversations/${id}`)).json().messages.length, 4);
  const newChat = await restarted.inject({ method: 'POST', url: '/chat', payload: { message: 'New chat' } });
  assert.notEqual(parseEvents(newChat.body)[0].conversationId, id);
  assert.deepEqual(requests[2].history, []);
  assert.equal((await restarted.inject('/conversations')).json().length, 2);
  assert.equal((await restarted.inject({ method: 'POST', url: '/chat', payload: { message: '' } })).statusCode, 400);
  assert.equal((await restarted.inject('/conversations/missing')).statusCode, 404);
});

test('failed executions preserve their error and release the conversation for follow-up', async (context) => {
  const { directory, db } = await testDatabase();
  const provider: AgentProvider = {
    async checkAvailability() { return { available: true, authenticated: true }; },
    async *execute() { yield { type: 'message', text: 'Starting' }; throw new Error('Provider failed'); },
  };
  const app = createApp({ provider, db });
  context.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  const response = await app.inject({ method: 'POST', url: '/chat', payload: { message: 'Fail' } });
  const events = parseEvents(response.body);
  assert.equal(events.at(-1).failed, true);
  const id = events[0].conversationId;
  const saved = (await app.inject(`/conversations/${id}`)).json();
  assert.equal(saved.messages[1].execution.status, 'failed');
  assert.equal(saved.messages[1].execution.error, 'Provider failed');
  assert.equal(saved.activeExecutionId, null);
  assert.equal((await app.inject({ method: 'POST', url: '/chat', payload: { conversationId: id, message: 'Again' } })).statusCode, 200);
});

test('a conversation accepts one active turn and recovers expired executions', async (context) => {
  const { directory, db } = await testDatabase();
  let release!: () => void;
  let entered!: () => void;
  const gate = new Promise<void>((resolve) => { release = resolve; });
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const provider: AgentProvider = {
    async checkAvailability() { return { available: true, authenticated: true }; },
    async *execute(request) {
      if (request.message === 'Hold') { entered(); await gate; }
      yield { type: 'message', text: 'Done' };
    },
  };
  const app = createApp({ provider, db });
  context.after(async () => { release(); await app.close(); await rm(directory, { recursive: true, force: true }); });
  const initial = await app.inject({ method: 'POST', url: '/chat', payload: { message: 'Initial' } });
  const conversationId = parseEvents(initial.body)[0].conversationId;
  const active = app.inject({ method: 'POST', url: '/chat', payload: { conversationId, message: 'Hold' } });
  try {
    await started;
    const concurrent = await app.inject({ method: 'POST', url: '/chat', payload: { conversationId, message: 'Concurrent' } });
    assert.equal(concurrent.statusCode, 409);
    assert.equal((await app.inject(`/conversations/${conversationId}`)).json().messages[3].execution.status, 'running');
  } finally { release(); await active; }
  assert.equal((await app.inject(`/conversations/${conversationId}`)).json().messages.length, 4);
  const { beginTurn } = await import('../src/services/conversations/conversation.service.ts');
  const abandoned = await beginTurn(db, { conversationId, message: 'Abandoned', history: [] });
  await db.conversation.update({ where: { id: conversationId }, data: { activeExecutionExpiresAt: new Date(0) } });
  const recovered = (await app.inject(`/conversations/${conversationId}`)).json();
  assert.equal(recovered.activeExecutionId, null);
  assert.equal(recovered.messages.find((message: { id: string }) => message.id === abandoned.assistantMessageId).execution.status, 'interrupted');
  assert.equal((await app.inject({ method: 'POST', url: '/chat', payload: { conversationId, message: 'Resume' } })).statusCode, 200);
});
