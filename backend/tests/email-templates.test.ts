import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createApp } from '../src/app.ts';
import { createActionRegistry } from '../src/registry/index.ts';
import { processDueMessages } from '../src/modules/crm/delivery.ts';

async function setup(context: TestContext) {
  const { directory, db } = await testDatabase();
  context.after(async () => { await db.$disconnect(); await rm(directory, { recursive: true, force: true }); });
  const registry = createActionRegistry();
  const run = (id: string, input: unknown, confirmed = false) => registry.get(id).execute(input, { db, confirmed });
  const person = await db.contact.create({ data: { firstName: 'Sam', email: 'sam@example.test', phone: '+12025550103' } });
  return { db, run, registry, contactId: person.id };
}
interface Template { id: string; version: number; current: { id: string; body: string; variables: string[] } }
interface Message { id: string; threadId: string; body: string; subject: string; status: string; templateVersionId: string }

test('M14 checks variables and preserves immutable email and SMS drafts across edits, restore and archive', async context => {
  const { db, run, contactId } = await setup(context);
  const data = { name: 'Invite', channel: 'email', subject: 'Hello {{person}}', body: 'Visit {{day}}.' };
  const created = await run('M14.A01', data) as Template;
  const templateId = created.id;
  const key = { templateId };
  const values = { person: 'Jules', day: 'Tuesday' };
  const input = { ...key, values };
  await assert.rejects(run('M14.A01', { ...data, name: ' invite ' }));
  await assert.rejects(run('M14.A01', { ...data, name: 'Invalid', body: '{{person.name}}' }));
  await assert.rejects(run('M14.A01', { ...data, name: 'No subject', subject: undefined }));
  assert.deepEqual(await run('M14.A08', { ...key, values: { person: 'Jules', wrong: 1 } }), { valid: false, missing: ['day'], unknown: ['wrong'] });
  await assert.rejects(run('M14.A09', { ...key, values: { ...values, person: 'Bad\r\nSubject' } }));
  const sample = await run('M14.A09', input) as { body: string; subject: string };
  assert.equal(sample.subject, 'Hello Jules');
  assert.equal(sample.body, 'Visit Tuesday.');
  assert.equal(await db.crmEntry.count(), 0);
  const draft = await run('M13.A01', { ...input, contactId }) as Message;
  assert.equal(draft.templateVersionId, created.current.id);
  await assert.rejects(run('M12.A01', { ...input, contactId }));
  await run('M14.A07', { ...key, variables: ['person', 'day', 'location'] });
  await run('M14.A04', { ...key, body: 'Visit {{location}}.', expectedVersion: 2 });
  await assert.rejects(run('M14.A04', { ...key, body: 'Old edit', expectedVersion: 2 }));
  await assert.rejects(run('M14.A09', { ...input, expectedVersion: 1 }));
  await assert.rejects(run('M14.A07', { ...key, variables: ['day'] }));
  const duplicate = await run('M14.A06', { ...key, name: 'Invite copy' }) as Template;
  assert.equal(duplicate.version, 1);
  assert.equal(duplicate.current.body, 'Visit {{location}}.');
  const restore = { ...key, version: 1 };
  await assert.rejects(run('M14.A10', restore), { code: 'CONFIRMATION_REQUIRED' });
  const restored = await run('M14.A10', restore, true) as Template;
  assert.equal(restored.version, 4);
  assert.equal(restored.current.body, data.body);
  const history = await run('M14.A02', key) as { versions: Template['current'][] };
  assert.equal(history.versions.length, 4);
  assert.equal(history.versions[3]?.id, created.current.id);
  await assert.rejects(run('M14.A05', key), { code: 'CONFIRMATION_REQUIRED' });
  await run('M14.A05', key, true);
  await assert.rejects(run('M14.A09', input));
  assert.equal((await run('M14.A03', { query: 'Invite' }) as { total: number }).total, 1);
  assert.equal((await run('M14.A03', { includeArchived: true }) as { total: number }).total, 2);
  assert.equal((await run('M13.A02', { emailId: draft.id }) as Message).body, 'Visit Tuesday.');
  const sms = await run('M14.A01', { channel: 'sms', name: 'Invite', body: 'Call {{person}}' }) as Template;
  const text = await run('M12.A01', { templateId: sms.id, contactId, values: { person: 'A$&B' } }) as Message;
  assert.equal(text.body, 'Call A$&B');
  assert.equal(text.templateVersionId, sms.current.id);
  await assert.rejects(run('M13.A01', { templateId: sms.id, contactId, values: { person: 'Jules' } }));
  await assert.rejects(run('M13.A06', { emailId: text.id }));
});

test('M13 isolates the email timeline, enforces approval and rechecks consent at delivery', async context => {
  const { db, run, contactId, registry } = await setup(context);
  const message = { contactId, subject: 'Demo available?', body: 'Is Monday open?' };
  const inbound = await run('M13.A09', message) as Message;
  const conversationId = inbound.threadId;
  const sms = await run('M12.A09', { contactId, body: 'Call me' }) as Message;
  assert.notEqual(sms.threadId, conversationId);
  const search = await run('M11.A02', { query: 'Demo available?' }) as { total: number };
  assert.equal(search.total, 1);
  const draft = async () => {
    const row = await run('M13.A01', { contactId, subject: 'Re: Demo', body: 'Yes, Monday.' }) as Message;
    return { emailId: row.id };
  };
  const first = await draft();
  await assert.rejects(run('M13.A03', first), { code: 'CONFIRMATION_REQUIRED' });
  assert.equal((await run('M13.A02', first) as { canSend: boolean }).canSend, true);
  const preview = await registry.get('M13.A03').preview!(db, first);
  assert.match(preview.description, /Re: Demo/);
  assert.match(preview.description, /Yes, Monday/);
  assert.match(preview.records[0]!.name, /sam@example.test/);
  await run('M13.A03', first, true);
  await assert.rejects(run('M13.A03', first, true));
  assert.equal((await run('M13.A06', first) as Message).status, 'delivered');
  assert.equal((await db.crmThread.findUniqueOrThrow({ where: { id: conversationId } })).unanswered, false);
  assert.equal((await db.crmThread.findUniqueOrThrow({ where: { id: sms.threadId } })).unanswered, true);
  const found = await run('M13.A07', { query: 'Demo', contactId }) as { total: number };
  assert.equal(found.total, 2);
  const when = new Date(Date.now() + 3600000);
  const scheduledAt = when.toISOString();
  const cancel = await draft();
  const later = await draft();
  await assert.rejects(run('M13.A04', { ...later, scheduledAt }), { code: 'CONFIRMATION_REQUIRED' });
  await assert.rejects(run('M13.A04', { ...later, scheduledAt: '2001-01-01T08:00:00Z' }, true));
  for (const item of [cancel, later]) await run('M13.A04', { ...item, scheduledAt }, true);
  await run('M13.A05', cancel);
  await processDueMessages(db, 'sms', when);
  assert.equal((await run('M13.A08', later) as Message).status, 'scheduled');
  await processDueMessages(db, 'email', when);
  assert.equal((await run('M13.A08', later) as Message).status, 'delivered');
  assert.equal((await run('M13.A08', cancel) as Message).status, 'cancelled');
  const pending = await draft();
  const fresh = await draft();
  await run('M13.A04', { ...pending, scheduledAt }, true);
  await run('M13.A10', { contactId });
  assert.equal((await run('M13.A08', pending) as Message).status, 'cancelled');
  await assert.rejects(run('M13.A03', fresh, true));
  await assert.rejects(draft());
  await run('M13.A09', message);
  const person = await db.contact.findUniqueOrThrow({ where: { id: contactId } });
  assert.equal(person.emailAllowed, false);
  assert.equal(person.smsAllowed, true);
  assert.equal(await db.crmThread.count(), 2);
});

test('template search, history, sample preview and email inbox use the frontend request format', async context => {
  const { db, run, contactId } = await setup(context);
  const app = createApp({ db });
  try {
    const row = await run('M14.A01', { channel: 'email', name: 'Reminder', subject: 'Demo for {{person}}', body: 'Hello {{person}}' }) as Template;
    const templateId = row.id;
    const values = { person: 'Sam' };
    const post = async (key: string, input: object) => {
      const reply = await app.inject({ method: 'POST', url: '/actions/' + key + '/execute', payload: { input } });
      assert.equal(reply.statusCode, 200, reply.body);
      return reply.json().result;
    };
    const page = { offset: 0, limit: 20 };
    assert.equal((await post('templates.search', { ...page, query: 'Reminder', channel: 'email', includeArchived: false })).templates[0].id, templateId);
    assert.equal((await post('templates.get', { ...page, templateId })).versions[0].body, row.current.body);
    const sample = await post('templates.render', { templateId, expectedVersion: 1, values });
    assert.equal(sample.subject, 'Demo for Sam');
    assert.equal(await db.crmEntry.count(), 0);
    const draft = await post('email.draft', { contactId, templateId, values });
    assert.equal(draft.subject, sample.subject);
    const search = await post('email.search', { ...page, query: 'Demo for Sam', status: 'draft' });
    assert.equal(search.messages[0].id, draft.id);
    assert.equal(search.messages[0].email, 'sam@example.test');
    assert.equal(search.messages[0].simulated, true);
    assert.equal((await post('sms.search', page)).total, 0);
    await assert.rejects(run('M14.A01', { channel: 'sms', name: 'Reserved', body: 'Hi {{constructor}}' }));
    await assert.rejects(run('M13.A01', { contactId, subject: 'Hello\r\nBCC: extra@example.test', body: 'Body' }));
  } finally {
    await app.close();
  }
});
