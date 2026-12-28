import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import type { AgentProvider, AgentRequest } from '@ask-ai/agent/types';
import { createApp } from '../src/app.ts';
import { createDatabaseClient } from '../src/database/client.ts';
import { testDatabase } from './helpers/database.ts';

async function setup(context: TestContext) {
  const { db, directory, path } = await testDatabase();
  await db.contact.createMany({ data: [
    { id: 'source', firstName: 'Sarah', lastName: 'Lee', email: 'sarah@example.test', smsAllowed: false },
    { id: 'target', firstName: 'Sara', phone: '5551234' },
  ] });
  const requests: AgentRequest[] = [];
  const provider: AgentProvider = {
    async checkAvailability() { return { available: true, authenticated: true }; },
    async *execute(request) {
      requests.push(request);
      if (request.message === 'follow-up') { yield { type: 'message', text: 'Following up' }; return; }
      const launching = request.message === 'launch campaign';
      const emailing = request.message === 'send email';
      const sending = request.message === 'send draft';
      const deleting = request.message === 'delete note';
      const merge = request.message === 'merge';
      const payload = { input: launching ? { campaignId: 'review-run' } : emailing ? { emailId: 'test-email' } : sending ? { smsId: 'demo-draft' } : deleting ? { noteId: 'demo-note' } : merge ? { sourceContactId: 'source', targetContactId: 'target' } : { contactId: 'source' } };
      const url = launching ? '/actions/campaigns.launch/execute' : emailing ? '/actions/email.send/execute' : sending ? '/actions/sms.send/execute' : deleting ? '/actions/notes.delete/execute' : merge ? '/actions/contacts.merge/execute' : '/actions/contacts.archive/execute';
      for (let attempt = 0; attempt < 2; attempt++) {
        const response = await app.inject({ method: 'POST', url, headers: { 'x-ask-ai-execution': request.executionId! }, payload });
        if (response.statusCode !== 409 || response.json().code !== 'CONFIRMATION_REQUIRED') throw new Error(response.body);
      }
      yield { type: 'message', text: 'Review this request and confirm or cancel.' };
      if (request.message === 'fail') yield { type: 'error', message: 'Interrupted provider' };
    },
  };
  let app = createApp({ db, provider });
  context.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  async function propose(message: string, conversationId?: string) {
    const reply = await app.inject({ method: 'POST', url: '/chat', payload: { message, conversationId } });
    assert.equal(reply.statusCode, 200);
    const frames = reply.body.trim().split('\n\n').map((frame) => JSON.parse(frame.slice(6)));
    const cards = frames.at(-1).confirmations;
    assert.equal(cards.length, 1, reply.body);
    return { conversationId: frames[0].conversationId, card: cards[0] };
  }
  return {
    db, requests, propose,
    async restart() { await app.close(); app = createApp({ provider, db: createDatabaseClient(`file:${path}`) }); },
    get: (id: string) => app.inject(`/conversations/${id}`),
    decide: (conversationId: string, id: string, decision: string, extra = {}) => app.inject({
      method: 'POST', url: `/conversations/${conversationId}/confirmations/${id}`, payload: { decision, ...extra },
    }),
    chat: (conversationId: string) => app.inject({ method: 'POST', url: '/chat', payload: { conversationId, message: 'follow-up' } }),
    direct: (payload: Record<string, unknown>) => app.inject({ method: 'POST', url: '/actions/contacts.archive/execute', payload }),
  };
}

test('archive is bound to the saved turn, survives restart and is idempotent across concurrent approvals', async (context) => {
  const api = await setup(context);
  const { conversationId, card } = await api.propose('archive');
  assert.equal(card.status, 'pending');
  assert.equal(card.preview.records[0].name, 'Sarah Lee');
  assert.equal((await api.db.contact.findUniqueOrThrow({ where: { id: 'source' } })).archivedAt, null);
  assert.equal((await api.direct({ input: { contactId: 'source' }, confirmed: true })).statusCode, 400);
  assert.equal((await api.direct({ input: { contactId: 'source' } })).statusCode, 409);
  assert.equal((await api.decide('wrong', card.id, 'confirm')).statusCode, 404);
  assert.equal((await api.decide(conversationId, card.id, 'confirm', { input: { contactId: 'target' } })).statusCode, 400);
  await api.restart();
  const restored = (await api.get(conversationId)).json().messages[1].execution.confirmations[0];
  assert.equal(restored.id, card.id);
  const replies = await Promise.all([api.decide(conversationId, card.id, 'confirm'), api.decide(conversationId, card.id, 'confirm')]);
  for (const response of replies) assert.equal(response.json().status, 'confirmed', response.body);
  const saved = (await api.get(conversationId)).json().messages[1].execution.confirmations[0];
  assert.equal(saved.status, 'confirmed');
  assert.equal((await api.decide(conversationId, card.id, 'cancel')).statusCode, 409);
  await api.chat(conversationId);
  assert.match(api.requests.at(-1)!.history!.at(-1)!.content, /Archived Sarah Lee/);
  assert.equal(api.requests.length, 2);
});

test('merge records both sides of the decision, preserves opt-outs and executes only once', async (context) => {
  const api = await setup(context);
  await api.db.company.create({ data: { id: 'shared', name: 'Shared', contacts: { create: [{ contactId: 'source' }, { contactId: 'target' }] } } });
  await api.db.company.create({ data: { id: 'extra', name: 'Extra', contacts: { create: [{ contactId: 'source' }] } } });
  const { conversationId, card } = await api.propose('merge');
  assert.deepEqual(card.preview.records.map((item: { id: string }) => item.id), ['source', 'target']);
  assert.equal((await api.decide(conversationId, card.id, 'confirm')).json().status, 'confirmed');
  assert.equal((await api.decide(conversationId, card.id, 'confirm')).json().status, 'confirmed');
  const source = await api.db.contact.findUniqueOrThrow({ where: { id: 'source' } });
  const target = await api.db.contact.findUniqueOrThrow({ where: { id: 'target' } });
  assert.ok(source.archivedAt);
  assert.equal(source.mergedIntoId, target.id);
  assert.equal(await api.db.companyContact.count({ where: { contactId: source.id } }), 0);
  assert.equal(await api.db.companyContact.count({ where: { contactId: target.id } }), 2);
  assert.equal(target.email, 'sarah@example.test');
  assert.equal(target.smsAllowed, false);
  assert.equal(await api.db.contactActivity.count({ where: { action: 'merged_contact' } }), 1);
});

test('cancel, outdated records, superseded turns and failed requests cannot mutate contacts', async (context) => {
  const api = await setup(context);
  const cancel = await api.propose('archive');
  assert.equal((await api.decide(cancel.conversationId, cancel.card.id, 'cancel')).json().status, 'cancelled');
  assert.equal((await api.decide(cancel.conversationId, cancel.card.id, 'confirm')).statusCode, 409);
  const stale = await api.propose('merge');
  await api.db.contact.update({ where: { id: 'target' }, data: { firstName: 'Changed' } });
  assert.equal((await api.decide(stale.conversationId, stale.card.id, 'confirm')).json().status, 'expired');
  const earlier = await api.propose('archive');
  await api.chat(earlier.conversationId);
  assert.equal((await api.decide(earlier.conversationId, earlier.card.id, 'confirm')).statusCode, 409);
  const failed = await api.propose('fail');
  assert.equal(failed.card.status, 'expired');
  assert.equal(await api.db.contactActivity.count(), 0);
  assert.equal(await api.db.contact.count({ where: { archivedAt: null } }), 2);
});

test('a new revision expires a pending note deletion and a fresh approval removes it', async context => {
  const api = await setup(context);
  await api.db.note.create({ data: { id: 'demo-note', body: 'Call today', revisions: { create: { body: 'Call today', version: 1 } } } });
  const pending = await api.propose('delete note');
  await api.db.note.update({ where: { id: 'demo-note' }, data: {
    body: 'Call tomorrow', version: 2, revisions: { create: { version: 2, body: 'Call tomorrow' } },
  } });
  assert.equal((await api.decide(pending.conversationId, pending.card.id, 'confirm')).json().status, 'expired');
  assert.equal(await api.db.noteRevision.count(), 2);
  const fresh = await api.propose('delete note');
  assert.equal((await api.decide(fresh.conversationId, fresh.card.id, 'confirm')).json().status, 'confirmed');
  assert.equal(await api.db.noteRevision.count(), 0);
});

test('SMS approvals bind the exact phone and draft and deliver only once', async context => {
  const api = await setup(context);
  const thread = await api.db.crmThread.create({ data: { contactId: 'target', unanswered: true } });
  const data = { threadId: thread.id, direction: 'outbound', body: 'Demo reply', status: 'draft' };
  await api.db.crmEntry.create({ data: { ...data, id: 'demo-draft', phone: '5551234' } });
  const original = await api.propose('send draft');
  assert.match(original.card.preview.description, /Demo reply/);
  assert.match(original.card.preview.records[0].name, /5551234/);
  await api.db.contact.update({ where: { id: 'target' }, data: { phone: '5554321' } });
  assert.equal((await api.decide(original.conversationId, original.card.id, 'confirm')).json().status, 'expired');
  assert.equal((await api.db.crmEntry.findUniqueOrThrow({ where: { id: 'demo-draft' } })).status, 'draft');
  await api.db.crmEntry.update({ where: { id: 'demo-draft' }, data: { phone: '5554321' } });
  const pending = await api.propose('send draft');
  const approve = () => api.decide(pending.conversationId, pending.card.id, 'confirm');
  assert.equal((await approve()).json().status, 'confirmed');
  assert.equal((await approve()).json().status, 'confirmed');
  assert.equal(await api.db.crmEntry.count({ where: { status: 'delivered' } }), 1);
  assert.equal((await api.db.crmThread.findUniqueOrThrow({ where: { id: thread.id } })).unanswered, false);
});

test('email review shows the rendered subject and expires after unsubscribe', async context => {
  const api = await setup(context);
  const thread = await api.db.crmThread.create({ data: { channel: 'email', contactId: 'source' } });
  await api.db.crmEntry.create({ data: { id: 'test-email', threadId: thread.id, direction: 'outbound', status: 'draft',
    email: 'sarah@example.test', subject: 'Hello Sarah', body: 'Review this draft' } });
  const pending = await api.propose('send email');
  assert.match(pending.card.preview.description, /Hello Sarah/);
  assert.match(pending.card.preview.description, /Review this draft/);
  assert.match(pending.card.preview.records[0].name, /sarah@example.test/);
  await api.db.contact.update({ where: { id: 'source' }, data: { emailAllowed: false } });
  assert.equal((await api.decide(pending.conversationId, pending.card.id, 'confirm')).json().status, 'expired');
  assert.equal((await api.db.crmEntry.findUniqueOrThrow({ where: { id: 'test-email' } })).status, 'draft');
});

test('campaign approval covers rendered copies, rejects a changed audience and queues once', async context => {
  const api = await setup(context);
  const template = await api.db.messageTemplate.create({ data: { name: 'Demo', normalizedName: 'demo', channel: 'email',
    versions: { create: { version: 1, subject: 'Invitation', body: 'Hello {{firstName}}', variables: ['firstName'] } } } });
  const campaignId = 'review-run';
  await api.db.automation.create({ data: { id: campaignId, kind: 'campaign', name: 'First invite',
    steps: [{ type: 'message', templateId: template.id }], contactIds: ['source'] } });
  const stale = await api.propose('launch campaign');
  assert.match(stale.card.preview.description, /Invitation/);
  assert.match(stale.card.preview.description, /Hello Sarah/);
  await api.db.contact.update({ where: { id: 'target' }, data: { email: 'second@example.test' } });
  await api.db.automation.update({ where: { id: campaignId }, data: { contactIds: ['target', 'source'] } });
  assert.equal((await api.decide(stale.conversationId, stale.card.id, 'confirm')).json().status, 'expired');
  assert.equal(await api.db.automationJob.count(), 0);
  const fresh = await api.propose('launch campaign');
  assert.match(fresh.card.preview.description, /Hello Sara\b/);
  const accept = () => api.decide(fresh.conversationId, fresh.card.id, 'confirm');
  assert.equal((await accept()).json().status, 'confirmed');
  assert.equal((await accept()).json().status, 'confirmed');
  assert.equal(await api.db.automationJob.count(), 2);
  assert.equal(await api.db.crmEntry.count(), 0);
});
