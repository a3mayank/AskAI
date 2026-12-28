import assert from 'node:assert/strict';
import { test } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';
import { processAutomations } from '../src/modules/crm/automation-worker.ts';

test('M17 and M18 qualify published responses and queue an approved workflow once', async context => {
  const { directory, db } = await testDatabase();
  context.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  const registry = createActionRegistry();
  const run = (id: string, input: unknown, confirmed = false) => registry.get(id).execute(input, { db, confirmed });
  const { id: contactId } = await db.contact.create({ data: { firstName: 'Jo' } });
  const { id: workflowId } = await run('M16.A01', { name: 'Follow up', contactIds: [contactId] }) as { id: string };
  await run('M16.A04', { workflowId, step: { type: 'task', title: 'Call buyer' } });
  await run('M16.A08', { workflowId, eventOnly: true }, true);
  const { id: formId } = await run('forms.create', { name: 'Intake', fields: [
    { key: 'budget', label: 'Budget', type: 'number' },
  ] }) as { id: string };
  const form = { formId };
  await run('forms.add_field', { ...form, field: { key: 'city', label: 'City', type: 'text' } });
  await run('forms.update_field', { ...form, key: 'city', label: 'Location' });
  await run('forms.reorder', { ...form, keys: ['city', 'budget'] });
  await run('forms.set_rules', { ...form, key: 'budget', rules: { required: true, min: 0 } });
  await run('forms.publish', form);
  await run('forms.update_field', { ...form, key: 'city', label: 'Draft only' });
  await run('forms.get', form);
  await run('forms.list', { published: true });
  const { id: triggerId } = await run('triggers.create', { name: 'Budget filter', eventType: 'task.created' }) as { id: string };
  const key = { triggerId };
  await run('triggers.set_event', { ...key, eventType: 'form.submitted' });
  await run('triggers.set_conditions', { ...key, conditions: { rules: [{ field: 'answer.budget', operator: 'gte', value: 100 }] } });
  await run('triggers.bind', { ...key, workflowId });
  await run('triggers.get', key);
  await run('triggers.list', {});
  const sample = { eventType: 'form.submitted', contactId, data: { 'answer.budget': 100, formId } };
  assert.equal((await run('triggers.test', { ...key, event: sample }) as { matched: boolean }).matched, true);
  assert.equal(await db.task.count(), 0);
  await assert.rejects(run('triggers.enable', key), { code: 'CONFIRMATION_REQUIRED' });
  await run('triggers.enable', key, true);
  await assert.rejects(run('triggers.set_event', { ...key, eventType: 'sms.received' }));
  const submit = (budget: number, requestId: string) => run('forms.submit', { formId, contactId, requestId, answers: { budget } });
  await assert.rejects(submit(-1, 'invalid'));
  await submit(10, 'low');
  await submit(100, 'high');
  await submit(100, 'high');
  await assert.rejects(submit(101, 'high'));
  const history = await run('triggers.history', key) as { items: { outcome: string }[] };
  assert.deepEqual(history.items.map(item => item.outcome).sort(), ['queued', 'skipped']);
  await processAutomations(db);
  assert.equal(await db.task.count({ where: { title: 'Call buyer', contactId } }), 1);
  await run('triggers.disable', key);
  await submit(150, 'after');
  const results = await run('forms.submissions', form) as { total: number; items: { fields: { label: string }[] }[] };
  assert.equal(results.total, 3);
  assert.equal(results.items[0]?.fields[0]?.label, 'Location');
  assert.equal((await run('triggers.history', key) as { total: number }).total, 2);

  await db.contact.update({ where: { id: contactId }, data: { phone: '+12025550141', email: 'jo@example.test' } });
  for (const eventType of ['task.created', 'tag.applied', 'email.received', 'sms.received']) {
    const trigger = await run('triggers.create', { name: eventType, eventType, workflowId }) as { id: string };
    await run('triggers.enable', { triggerId: trigger.id }, true);
  }
  await run('M06.A01', { title: 'Manual task', contactId });
  await run('M12.A09', { contactId, body: 'Please call' });
  await run('M13.A09', { contactId, subject: 'Hello', body: 'Interested' });
  const tag = await run('tags.create', { name: 'Buyer' }) as { id: string };
  const link = { recordType: 'contact', recordId: contactId, tagId: tag.id };
  await run('tags.apply', link);
  await run('tags.apply', link);
  await processAutomations(db);
  assert.equal(await db.task.count({ where: { title: 'Call buyer' } }), 5);
  await processAutomations(db);
  assert.equal(await db.task.count(), 6);
});
