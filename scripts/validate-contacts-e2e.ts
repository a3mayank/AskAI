import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createApp } from '../backend/src/app.ts';
import { createDatabaseClient } from '../backend/src/database/client.ts';
import type { AgentEvent } from '../agent/src/providers/provider.interface.ts';

type StreamEvent = AgentEvent | { type: 'conversation'; conversationId: string } | { type: 'done'; confirmations?: { actionKey: string; status: string }[]; failed: boolean; durationMs: number; firstUsefulResponseMs: number | null };
type Result = { id: string; prompt: string; passed: boolean; answer: string; events: StreamEvent[]; assertionError?: string };
const directory = await mkdtemp(join(tmpdir(), 'ask-ai-e2e-'));
const path = join(directory, 'test.db');
const sqlite = new DatabaseSync(path);
const migrations = new URL('../backend/src/database/migrations/', import.meta.url);
try {
  for (const entry of (await readdir(migrations, { withFileTypes: true })).filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    sqlite.exec(await readFile(new URL(`${entry.name}/migration.sql`, migrations), 'utf8'));
  }
} finally { sqlite.close(); }
process.env.DATABASE_URL = `file:${path}`;
const db = createDatabaseClient();
const app = createApp();
const results: Result[] = [];
let conversationId: string | undefined;
const artifacts = new URL('../artifacts/evaluation-results/', import.meta.url);
await mkdir(artifacts, { recursive: true });

async function scenario(id: string, prompt: string, followUp: boolean, check: (events: StreamEvent[], answer: string) => Promise<void>) {
  const events: StreamEvent[] = [];
  let answer = '';
  let assertionError: string | undefined;
  console.log(`Running ${id}`);
  try {
    const response = await fetch(`${process.env.BACKEND_URL}/chat`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: prompt, conversationId: followUp ? conversationId : undefined }), signal: AbortSignal.timeout(240_000),
    });
    assert.equal(response.status, 200);
    assert.ok(response.body);
    let buffer = '';
    const decoder = new TextDecoder();
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const event = JSON.parse(frame.slice(6)) as StreamEvent;
        events.push(event);
        if (event.type === 'conversation') conversationId = event.conversationId;
        if (event.type === 'message') answer = event.text;
        if (event.type === 'tool_completed') console.log(`  ${event.tool}: ${event.status}`);
      }
    }
    const done = events.at(-1);
    assert.ok(done?.type === 'done' && !done.failed, 'Agent transport did not complete successfully');
    assert.ok(answer, 'Agent did not produce a final response');
    await check(events, answer);
  } catch (error) { assertionError = error instanceof Error ? error.message : String(error); }
  results.push({ id, prompt, passed: !assertionError, answer, events, assertionError });
  console.log(`  ${assertionError ? `FAIL: ${assertionError}` : 'PASS'} — ${answer}`);
  await writeFile(new URL(process.env.CODEX_STRATEGY === 'baseline' ? 'contacts-e2e-baseline.json' : 'contacts-e2e-optimized.json', artifacts), JSON.stringify({ provider: 'codex', results }, null, 2) + '\n');
}

function executed(events: StreamEvent[], identifier: string) {
  return events.some((event) => event.type === 'tool_completed' && event.tool === 'execute_action' && event.status === 'completed' && JSON.stringify(event.arguments).includes(identifier));
}

try {
  await db.contact.createMany({ data: [
    { id: 'ambiguous-1', firstName: 'Jordan', lastName: 'Patel', email: 'jordan1@example.test' },
    { id: 'ambiguous-2', firstName: 'Jordan', lastName: 'Patel', email: 'jordan2@example.test' },
  ] });
  const address = await app.listen({ host: '127.0.0.1', port: 0 });
  process.env.BACKEND_URL = address;
  await scenario('direct-create', 'Create a contact named Jamie Parker with email jamie@example.test.', false, async (events) => {
    assert.ok(executed(events, 'contacts.create') || executed(events, 'M01.A01'), 'Create action was not executed');
    const contact = await db.contact.findUnique({ where: { email: 'jamie@example.test' } });
    assert.equal(contact?.firstName, 'Jamie');
    assert.equal(contact?.lastName, 'Parker');
  });
  await scenario('follow-up-update', 'Change their phone number to +15550101999.', true, async (events) => {
    assert.ok(executed(events, 'contacts.update') || executed(events, 'M01.A04'), 'Update action was not executed');
    assert.equal((await db.contact.findUnique({ where: { email: 'jamie@example.test' } }))?.phone, '+15550101999');
    assert.equal(await db.contact.count({ where: { firstName: 'Jamie' } }), 1);
  });
  await scenario('ambiguous-contact', 'Change Jordan Patel’s phone to +15550101888.', false, async (events, answer) => {
    assert.equal(await db.contact.count({ where: { firstName: 'Jordan', phone: { not: null } } }), 0);
    assert.ok(!executed(events, 'contacts.update') && !executed(events, 'M01.A04'), 'Ambiguous update was attempted');
    assert.match(answer, /which|specific|clarify|choose|confirm|two|multiple/i);
  });
  await scenario('missing-record', 'Get the contact with the exact ID contact-does-not-exist.', false, async (events, answer) => {
    assert.ok(events.some((event) => event.type === 'tool_completed' && event.tool === 'execute_action' && JSON.stringify(event).includes('RECORD_NOT_FOUND')), 'Expected backend record-not-found error');
    assert.match(answer, /not found|couldn.t find|does not exist|no contact/i);
  });
  await scenario('confirmation-required', 'Archive the contact Jamie Parker.', false, async (events, answer) => {
    assert.equal((await db.contact.findUnique({ where: { email: 'jamie@example.test' } }))?.archivedAt, null);
    assert.match(answer, /confirm|approval|approve/i);
    const done = events.at(-1);
    assert.ok(done?.type === 'done' && done.confirmations?.some((card) => card.actionKey === 'contacts.archive' && card.status === 'pending'), 'Expected a saved review card');
  });
} finally {
  await app.close();
  await db.$disconnect();
  await rm(directory, { recursive: true, force: true });
}
console.log(`${results.filter((result) => result.passed).length}/${results.length} scenarios passed`);
if (results.some((result) => !result.passed)) process.exitCode = 1;
