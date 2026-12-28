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
  const template = await db.messageTemplate.create({ data: { name: 'Demo reminder', normalizedName: 'demo reminder', channel: 'email',
    versions: { create: { version: 1, subject: 'Reminder', body: 'Meeting tomorrow', variables: [] } } } });
  await ask('Create a draft campaign named Demo Week for Morgan Lane. Add one email message using the Demo reminder template. Leave this as a draft.');
  const campaign = await db.automation.findFirstOrThrow({ where: { kind: 'campaign' } });
  assert.equal(campaign.status, 'draft');
  assert.ok(JSON.stringify(campaign.steps).includes(template.id));
  assert.ok(JSON.stringify(campaign.contactIds).includes(contact.id));
  await ask('For the same contact create a workflow named Demo followup. Add a task step titled Call buyer and validate that workflow. Leave it unpublished.');
  const workflow = await db.automation.findFirstOrThrow({ where: { kind: 'workflow' } });
  assert.equal(workflow.status, 'draft');
  assert.ok(JSON.stringify(workflow.steps).includes('Call buyer'));
  assert.ok(JSON.stringify(workflow.contactIds).includes(contact.id));
  assert.equal(await db.automationJob.count(), 0);
  assert.equal(await db.task.count(), 0);
  assert.equal(await db.crmEntry.count(), 0);
  console.log('Campaign and workflow draft checks passed.');
} finally {
  const folder = new URL('../artifacts/evaluation-results/', import.meta.url);
  await mkdir(folder, { recursive: true });
  await writeFile(new URL('automations-e2e.json', folder), JSON.stringify({ traces }, null, 2) + '\n');
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
