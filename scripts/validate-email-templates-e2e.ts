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
  const contact = await db.contact.create({ data: { firstName: 'Morgan', lastName: 'Lane', email: 'morgan@example.test' } });
  await ask('Create an email template named Demo invite with subject "Welcome {{firstName}}" and body "Hello {{firstName}}, are you free on {{day}}?" Use it to draft an email for Morgan Lane with firstName Morgan and day Monday. Keep it as a draft.');
  const row = await db.crmEntry.findFirstOrThrow({ where: { thread: { channel: 'email', contactId: contact.id } } });
  assert.equal(row.status, 'draft');
  assert.equal(row.subject, 'Welcome Morgan');
  assert.equal(row.body, 'Hello Morgan, are you free on Monday?');
  assert.ok(row.templateVersionId);
  await ask('Change the body of that template to "Hello {{firstName}}, see you on {{day}}." Preview the original saved email draft and show its text.');
  const original = await db.crmEntry.findUniqueOrThrow({ where: { id: row.id } });
  assert.equal(original.body, row.body);
  assert.equal(original.status, 'draft');
  assert.equal(await db.templateVersion.count(), 2);
  assert.equal(await db.crmEntry.count(), 1);
  console.log('Email and template workflow passed.');
} finally {
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('email-templates-e2e.json', folder), JSON.stringify({ traces }, null, 2) + '\n');
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
