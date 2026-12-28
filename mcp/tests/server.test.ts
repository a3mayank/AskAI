import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { BackendClient } from '../src/clients/backend.client.ts';
import { createMcpServer } from '../src/server.ts';

test('MCP exposes four tools and forwards validated calls and backend failures', async (context) => {
  const calls: { path: string; method?: string; body?: unknown }[] = [];
  context.mock.method(globalThis, 'fetch', async (url: URL, options: RequestInit) => {
    calls.push({ path: url.pathname + url.search, method: options.method, body: options.body ? JSON.parse(String(options.body)) : undefined });
    if (url.pathname.endsWith('/execute') && String(options.body).includes('archive')) return Response.json({ code: 'CONFIRMATION_REQUIRED' }, { status: 409 });
    if (url.pathname.endsWith('/execute')) return Response.json({ actionId: 'M01.A01', result: { id: 'contact-test' } });
    if (url.pathname === '/modules') return Response.json([{ id: 'M01', actionCount: 10 }]);
    if (url.pathname === '/actions') return Response.json([{ id: 'M01.A01' }]);
    return Response.json({ id: 'M01.A01', inputSchema: { type: 'object' } });
  });
  const server = createMcpServer(new BackendClient('http://localhost:3000'));
  const client = new Client({ name: 'test-client', version: '1.0.0' });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  context.after(async () => { await client.close(); await server.close(); });
  await server.connect(serverTransport);
  await client.connect(clientTransport);
  assert.deepEqual((await client.listTools()).tools.map((tool) => tool.name).sort(), ['describe_action', 'execute_action', 'list_modules', 'search_actions']);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    const content = result.content as { type: string; text: string }[];
    return { error: result.isError, data: JSON.parse(content[0].text) };
  };
  assert.equal((await call('list_modules')).data[0].actionCount, 10);
  await call('search_actions', { query: 'create contact', limit: 5 });
  assert.equal(calls.at(-1)?.path, '/actions?q=create+contact&limit=5');
  assert.equal((await call('describe_action', { identifier: 'M01.A01' })).data.inputSchema.type, 'object');
  assert.equal((await call('execute_action', { identifier: 'contacts.create', input: { firstName: 'Test' } })).data.result.id, 'contact-test');
  assert.deepEqual(calls.at(-1)?.body, { input: { firstName: 'Test' } });
  const failure = await call('execute_action', { identifier: 'contacts.archive', input: { contactId: 'archive' } });
  assert.equal(failure.error, true);
  assert.equal(failure.data.error.code, 'CONFIRMATION_REQUIRED');
});
