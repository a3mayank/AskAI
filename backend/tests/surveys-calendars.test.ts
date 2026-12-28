import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';

async function fixture(context: TestContext) {
  const { directory, db } = await testDatabase();
  context.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  const registry = createActionRegistry();
  const run = (key: string, input: unknown, confirmed = false) => registry.get(key).execute(input, { db, confirmed });
  return { db, run };
}

test('M19 validates forward-only branching, immutable definitions, retries and summary denominators', async context => {
  const { db, run } = await fixture(context);
  const { id: contactId } = await db.contact.create({ data: { firstName: 'Rae' } });
  const { id: surveyId } = await run('surveys.create', { name: 'Service', questions: [
    { key: 'used', type: 'yes_no', label: 'Used service?' },
  ] }) as { id: string };
  const id = { surveyId };
  const question = { key: 'score', type: 'rating', label: 'Score' };
  await run('surveys.add_question', { ...id, question });
  await assert.rejects(run('surveys.add_question', { ...id, question }));
  await run('surveys.update_question', { ...id, question: { ...question, label: 'Service rating' } });
  await run('surveys.add_question', { ...id, question: { key: 'source', type: 'choice', label: 'Source', options: ['Referral', 'Search'] } });
  const rule = { from: 'used', equals: false, to: 'source' };
  await assert.rejects(run('surveys.set_branches', { ...id, branches: [{ ...rule, to: 'used' }] }));
  await run('surveys.set_branches', { ...id, branches: [rule] });
  await assert.rejects(run('surveys.publish', { ...id, expectedRevision: 1 }));
  await run('surveys.publish', id);
  assert.equal((await run('surveys.list', { status: 'published' }) as { total: number }).total, 1);
  assert.equal((await run('surveys.get', id) as { status: string }).status, 'published');
  await assert.rejects(run('surveys.add_question', { ...id, question: { ...question, key: 'second' } }));
  const submit = (requestId: string, answers: unknown) => run('surveys.submit', { ...id, requestId, contactId, answers });
  const skipped = { used: false, source: 'Referral' };
  await assert.rejects(submit('bad', { ...skipped, score: 2 }));
  await assert.rejects(submit('bad', { ...skipped, used: true }));
  await assert.rejects(submit('bad', { ...skipped, source: 'Unknown' }));
  await assert.rejects(submit('bad', { ...skipped, used: true, score: 6 }));
  const first = await submit('once', skipped);
  assert.deepEqual(await submit('once', skipped), first);
  await assert.rejects(submit('once', { ...skipped, source: 'Search' }));
  await submit('second', { used: true, score: 5, source: 'Search' });
  await submit('third', { used: true, score: 2, source: 'Search' });
  await assert.rejects(run('surveys.close', id), { code: 'CONFIRMATION_REQUIRED' });
  await run('surveys.close', id, true);
  await assert.rejects(submit('late', skipped));
  const result = await run('surveys.summary', id) as { total: number; items: { answered: number; average: number; counts: unknown[] }[] };
  assert.equal(result.total, 3);
  assert.equal(result.items[1]?.answered, 2);
  assert.equal(result.items[1]?.average, 3.5);
  assert.ok(result.items[2]?.counts.some(entry => JSON.stringify(entry) === JSON.stringify({ value: 'Search', count: 2 })));
});

test('M20 validates calendar changes, active hosts and confirmation before retirement', async context => {
  const { db, run } = await fixture(context);
  const host = await db.user.create({ data: { name: 'Jo', email: 'jo@example.test' } });
  const { id: calendarId } = await run('calendars.create', { name: 'Discovery' }) as { id: string };
  const id = { calendarId };
  await run('calendars.update', { ...id, name: 'Customer discovery', description: 'Call' });
  await assert.rejects(run('calendars.set_timezone', { ...id, timezone: 'Wrong/Place' }));
  await run('calendars.set_timezone', { ...id, timezone: 'Asia/Kolkata' });
  await assert.rejects(run('calendars.assign_host', { ...id, hostId: 'missing' }));
  await run('calendars.assign_host', { ...id, hostId: host.id });
  await assert.rejects(run('calendars.set_duration', { ...id, durationMinutes: 0 }));
  await run('calendars.set_duration', { ...id, durationMinutes: 45 });
  await assert.rejects(run('calendars.set_buffer', { ...id, bufferMinutes: -1 }));
  await run('calendars.set_buffer', { ...id, bufferMinutes: 10 });
  await run('calendars.set_visibility', { ...id, visibility: 'team' });
  assert.deepEqual(await run('calendars.get', id), {
    id: calendarId, name: 'Customer discovery', description: 'Call', hostId: host.id, timezone: 'Asia/Kolkata',
    durationMinutes: 45, bufferMinutes: 10, visibility: 'team', archivedAt: null,
    updatedAt: (await db.bookingCalendar.findUniqueOrThrow({ where: { id: calendarId } })).updatedAt.toISOString(),
  });
  await assert.rejects(run('calendars.archive', id), { code: 'CONFIRMATION_REQUIRED' });
  await run('calendars.archive', id, true);
  await assert.rejects(run('calendars.update', { ...id, name: 'Blocked' }));
  assert.equal((await run('calendars.list', {}) as { total: number }).total, 0);
  assert.equal((await run('calendars.list', { includeArchived: true, visibility: 'private', hostId: host.id }) as { total: number }).total, 1);
});
