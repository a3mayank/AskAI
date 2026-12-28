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
  process.env.BACKEND_URL = await app.listen({ host: '127.0.0.1', port: 0 });
  const person = await db.contact.create({ data: { firstName: 'Morgan', lastName: 'Lane', email: 'morgan@example.test' } });
  await ask('Create a numeric contact custom field called Renewal Amount and set it to 850 for Morgan Lane.');
  const field = await db.customField.findFirstOrThrow();
  const key = { fieldId_recordId: { fieldId: field.id, recordId: person.id } };
  assert.equal((await db.fieldValue.findUniqueOrThrow({ where: key })).value, 850);
  await ask('Create a contact smart list named Renewals for records where that field is at least 500. Preview it and name the matching people.');
  const list = await db.smartList.findFirstOrThrow();
  assert.equal(list.name, 'Renewals');
  assert.ok(JSON.stringify(list.rules).includes(field.id));
  const preview = await app.inject({ method: 'POST', url: '/actions/smart_lists.preview/execute', payload: { input: { listId: list.id } } });
  assert.equal(preview.json().result.records[0].recordId, person.id);
  await ask('Change that contact’s Renewal Amount to 100. How many records match that same list now?');
  assert.equal((await db.fieldValue.findUniqueOrThrow({ where: key })).value, 100);
  const count = await app.inject({ method: 'POST', url: '/actions/smart_lists.count/execute', payload: { input: { listId: list.id } } });
  assert.equal(count.json().result.total, 0);
  console.log('Live field and list workflow passed.');
} finally {
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('lists-fields-e2e.json', folder), JSON.stringify({ traces }, null, 2) + '\n');
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
