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
  await ask('Create a pipeline named Direct Sales with Discovery and Proposal stages. Create an opportunity named Orion Renewal worth 1250 in its Proposal stage.');
  const deal = await db.opportunity.findFirstOrThrow({ include: { stage: { include: { pipeline: true } } } });
  assert.equal(deal.stage?.pipeline.name, 'Direct Sales');
  assert.equal(deal.stage?.name, 'Proposal');
  assert.equal(Number(deal.amount), 1250);
  await ask('Create one high priority task titled Call buyer linked to that opportunity.');
  const task = await db.task.findFirstOrThrow();
  assert.equal(task.opportunityId, deal.id);
  assert.equal(task.priority, 'high');
  assert.equal(await db.task.count(), 1);
  console.log('Sales workflow passed.');
} finally {
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('sales-e2e.json', folder), JSON.stringify({ traces }, null, 2) + '\n');
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
