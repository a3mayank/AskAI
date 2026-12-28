import { createApp } from '../src/app.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';
import { processAutomations } from '../src/modules/crm/automation-worker.ts';

async function setup(context: TestContext) {
  const { directory, db } = await testDatabase();
  context.after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
  const registry = createActionRegistry();
  const run = (id: string, input: unknown, confirmed = false) => registry.get(id).execute(input, { db, confirmed });
  const person = await db.contact.create({ data: { firstName: 'Sam', email: 'sam@example.test', phone: '+12025550103' } });
  return { db, run, registry, contactId: person.id };
}
interface Created { id: string }
interface Report { total: number; delivered: number; skipped: number; audience: number; pending: number }

test('M15 schedules a frozen audience and content, respects pauses and rechecks permission', async context => {
  const { db, run, registry, contactId } = await setup(context);
  const other = await db.contact.create({ data: { firstName: 'Lee', email: 'lee@example.test' } });
  const template = await run('M14.A01', { channel: 'email', name: 'Launch', subject: 'Next steps', body: 'Start {{date}}' }) as Created;
  const audience = await run('M09.A01', { recordType: 'contact', name: 'Audience', rules: [{ field: 'email', operator: 'present' }] }) as Created;
  const { id: campaignId } = await run('M15.A01', { name: 'Launch day' }) as Created;
  const key = { campaignId };
  await assert.rejects(run('M15.A07', key, true));
  await run('M15.A04', { ...key, listId: audience.id });
  await run('M15.A05', { ...key, templateId: template.id, values: { date: 'Tuesday' } });
  const start = new Date(Date.now() + 3600000);
  await run('M15.A06', { ...key, startsAt: start.toISOString() });
  assert.equal((await run('M15.A03', { query: 'Launch' }) as { total: number }).total, 1);
  const preview = await registry.get('M15.A07').preview!(db, key);
  assert.match(preview.description, /Start Tuesday/);
  assert.match(preview.description, /lee@example.test/);
  await assert.rejects(run('M15.A07', key), { code: 'CONFIRMATION_REQUIRED' });
  assert.equal(await db.automationJob.count(), 0);
  await run('M15.A07', key, true);
  await assert.rejects(run('M15.A07', key, true));
  await assert.rejects(run('M15.A04', { ...key, contactIds: [contactId] }));
  await run('M14.A04', { templateId: template.id, body: 'Edited after approval' });
  await db.contact.create({ data: { firstName: 'New', email: 'new@example.test' } });
  await run('M13.A10', { contactId: other.id });
  await processAutomations(db);
  assert.equal(await db.crmEntry.count(), 0);
  await run('M15.A08', key);
  await processAutomations(db, start);
  assert.equal(await db.crmEntry.count(), 0);
  await assert.rejects(run('M15.A09', key), { code: 'CONFIRMATION_REQUIRED' });
  await run('M15.A09', key, true);
  await processAutomations(db, start);
  await processAutomations(db, start);
  const delivered = await db.crmEntry.findFirstOrThrow({ include: { thread: true } });
  assert.equal(delivered.thread.contactId, contactId);
  assert.equal(delivered.body, 'Start Tuesday');
  assert.equal(delivered.status, 'delivered');
  assert.equal(await db.crmEntry.count(), 1);
  const metrics = await run('M15.A10', key) as Report;
  assert.equal(metrics.total, 2);
  assert.equal(metrics.audience, 2);
  assert.equal(metrics.skipped, 1);
  assert.equal(metrics.delivered, 1);
  const record = await run('M15.A02', key) as { status: string; report: Report };
  assert.equal(record.status, 'completed');
  assert.deepEqual(record.report, metrics);
});

test('M16 validates, revises and executes ordered contact operations once across pause and republish', async context => {
  const { db, run, contactId } = await setup(context);
  const tag = await run('M08.A01', { name: 'Follow-up' }) as Created;
  const { id: workflowId } = await run('M16.A01', { name: 'Onboarding', contactIds: [contactId, contactId] }) as Created;
  const key = { workflowId };
  const valid = async () => (await run('M16.A07', key) as { valid: boolean }).valid;
  assert.equal(await valid(), false);
  const add = (step: unknown) => run('M16.A04', { ...key, step });
  await add({ type: 'task', title: 'Old' });
  await add({ type: 'add_tag', tagId: 'missing' });
  assert.equal(await valid(), false);
  await run('M16.A06', { ...key, position: 2 });
  await run('M16.A05', { ...key, position: 1, step: { type: 'task', title: 'Call buyer' } });
  await add({ type: 'add_tag', tagId: tag.id, delayMinutes: 30 });
  await add({ type: 'remove_tag', tagId: tag.id });
  assert.equal(await valid(), true);
  assert.equal((await run('M16.A03', {}) as { total: number }).total, 1);
  assert.equal((await run('M16.A02', key) as { steps: unknown[] }).steps.length, 3);
  await assert.rejects(run('M16.A08', key), { code: 'CONFIRMATION_REQUIRED' });
  await run('M16.A08', key, true);
  await processAutomations(db);
  assert.equal((await db.task.findFirstOrThrow()).title, 'Call buyer');
  await run('M16.A09', key);
  const future = new Date(Date.now() + 3600000);
  await processAutomations(db, future);
  assert.equal(await db.tagLink.count(), 0);
  await run('M16.A08', key, true);
  await processAutomations(db);
  assert.equal(await db.tagLink.count(), 0);
  await processAutomations(db, future);
  assert.equal(await db.tagLink.count(), 1);
  await processAutomations(db, future);
  assert.equal(await db.tagLink.count(), 0);
  assert.equal(await db.task.count(), 1);
  const history = await run('M16.A10', { workflowId, contactId }) as { jobs: { status: string; resultId: string }[] };
  assert.deepEqual(history.jobs.map(j => j.status), ['completed', 'completed', 'completed']);
  assert.ok(history.jobs.every(j => j.resultId));
  await assert.rejects(run('M16.A08', key, true));
  await assert.rejects(run('M16.A06', { ...key, position: 1 }));
});

test('invalid saved input fails only that contact and prevents its dependent effects', async context => {
  const { db, run, contactId } = await setup(context);
  const other = await db.contact.create({ data: { firstName: 'Robin' } });
  const { id: workflowId } = await run('M16.A01', { name: 'Recovery', contactIds: [contactId, other.id] }) as Created;
  for (const title of ['Initial call', 'Follow up']) {
    await run('M16.A04', { workflowId, step: { type: 'task', title } });
  }
  await run('M16.A08', { workflowId }, true);
  await db.automationJob.updateMany({ where: { contactId, position: 1 }, data: { payload: { type: 'invalid' } } });
  await processAutomations(db);
  await processAutomations(db);
  const jobs = await db.automationJob.findMany({ where: { contactId }, orderBy: { position: 'asc' } });
  assert.deepEqual(jobs.map(item => item.status), ['failed', 'skipped']);
  assert.equal(await db.task.count({ where: { contactId } }), 0);
  assert.equal(await db.task.count({ where: { contactId: other.id } }), 2);
  assert.equal((await db.automation.findUniqueOrThrow({ where: { id: workflowId } })).status, 'completed');
});

test('the page endpoints read draft steps and report validation failures without starting a run', async context => {
  const { db, run, contactId } = await setup(context);
  const { id: workflowId } = await run('M16.A01', { name: 'Checklist', contactIds: [contactId] }) as Created;
  const { id: campaignId } = await run('M15.A01', { name: 'Checklist messages', contactIds: [contactId] }) as Created;
  const app = createApp({ db });
  try {
    const read = async (key: string, input: object) => {
      const response = await app.inject({ method: 'POST', url: '/actions/' + key + '/execute', payload: { input } });
      assert.equal(response.statusCode, 200, response.body);
      return response.json().result;
    };
    const page = { limit: 20, offset: 0 };
    const filter = { ...page, query: 'Check', status: 'draft' };
    assert.equal((await read('campaigns.list', filter)).items[0].id, campaignId);
    assert.equal((await read('workflows.list', filter)).items[0].id, workflowId);
    assert.equal((await read('campaigns.get', { ...page, campaignId })).report.total, 0);
    assert.equal((await read('workflows.validate', { workflowId })).valid, false);
    const step = { type: 'task', title: 'Call customer' };
    await read('workflows.add_step', { workflowId, step });
    const detail = await read('workflows.get', { ...page, workflowId });
    assert.equal(detail.steps[0].title, step.title);
    assert.equal(detail.steps[0].delayMinutes, 0);
    assert.equal((await read('workflows.validate', { workflowId })).valid, true);
    assert.equal(await db.automationJob.count(), 0);
    assert.equal(await db.task.count(), 0);
    assert.equal((await app.inject('/modules')).json().length, 50);
  } finally {
    await app.close();
  }
});
