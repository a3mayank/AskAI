import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createApp } from '../backend/src/app.ts';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import type { AgentEvent } from '../agent/src/providers/provider.interface.ts';

type Event = AgentEvent | { type: 'conversation'; conversationId: string } | { type: 'done'; failed: boolean; durationMs: number };
const { db, directory } = await testDatabase();
const app = createApp({ db });
const traces: { prompt: string; events: Event[] }[] = [];
let conversationId: string | undefined;
async function ask(prompt: string) {
  const response = await fetch(`${process.env.BACKEND_URL}/chat`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: prompt, conversationId }), signal: AbortSignal.timeout(240000),
  });
  assert.equal(response.status, 200);
  const events = (await response.text()).trim().split('\n\n').map((line) => JSON.parse(line.slice(6)) as Event);
  traces.push({ prompt, events });
  const start = events[0];
  assert.ok(start?.type === 'conversation');
  if (conversationId) assert.equal(start.conversationId, conversationId);
  conversationId = start.conversationId;
  const done = events.at(-1);
  assert.ok(done?.type === 'done' && !done.failed, 'Agent execution failed');
  const calls = events.filter((event) => event.type === 'tool_completed' && event.tool === 'execute_action' && event.status === 'completed');
  const answer = events.filter((event) => event.type === 'message').at(-1)?.text ?? '';
  console.log(prompt, answer, done.durationMs, 'ms');
  assert.ok(calls.length, 'Expected a business action');
  return { answer, calls };
}
try {
  await db.contact.create({ data: { id: 'sarah-demo', firstName: 'Sarah', lastName: 'Morgan', email: 'sarah@example.test' } });
  process.env.BACKEND_URL = await app.listen({ host: '127.0.0.1', port: 0 });
  const first = await ask('Create Acme Corp, link Sarah Morgan to it, and show me everyone at the company.');
  const company = await db.company.findFirstOrThrow({ where: { name: 'Acme Corp' } });
  assert.equal(await db.company.count(), 1);
  assert.equal(company.managerId, null);
  assert.equal(await db.contact.count(), 1);
  assert.equal(await db.companyContact.count({ where: { companyId: company.id, contactId: 'sarah-demo' } }), 1);
  assert.match(first.answer, /Sarah Morgan/i);
  for (const [key, id] of [['contacts.search', 'M01.A03'], ['companies.create', 'M02.A01'], ['companies.link_contact', 'M02.A06'], ['companies.list_contacts', 'M02.A10']]) {
    assert.ok(first.calls.some((call) => call.type === 'tool_completed' && [key, id].includes((call.arguments as { identifier: string }).identifier)), `Missing ${key}`);
  }
  const second = await ask('Who manages that account?');
  assert.match(second.answer, /unassigned|no (?:assigned )?(?:account )?manager|not (?:yet )?assigned|doesn.t have|hasn.t been assigned|no one/i);
  assert.ok(second.calls.some((event) => event.type === 'tool_completed' && JSON.stringify(event.result).includes(company.id)));
  assert.equal((await db.company.findUniqueOrThrow({ where: { id: company.id } })).managerId, null);
  console.log('Cross-module workflow and contextual manager lookup passed.');
} finally {
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('companies-e2e.json', folder), JSON.stringify({ traces }, null, 2) + '\n');
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
