import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import type { AgentProvider } from '@ask-ai/agent/types';
import { createApp } from '../src/app.ts';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';
import { companiesModule } from '../src/modules/crm/companies/index.ts';

async function setup(context: TestContext) {
  const { directory, db } = await testDatabase();
  await db.contact.createMany({ data: [{ id: 'person-1', firstName: 'Sarah', lastName: 'Morgan' }, { id: 'person-2', firstName: 'Alex', lastName: 'Chen' }] });
  await db.user.createMany({ data: [{ id: 'manager', name: 'Taylor Reed', email: 'taylor@example.test' }, { id: 'inactive', name: 'Inactive', email: 'inactive@example.test', active: false }] });
  const registry = createActionRegistry();
  const provider: AgentProvider = {
    async checkAvailability() { return { available: true, authenticated: true }; },
    async *execute(request) {
      const { key, input } = JSON.parse(request.message);
      const reply = await app.inject({ method: 'POST', url: `/actions/companies.${key}/execute`, payload: { input }, headers: { 'x-ask-ai-execution': request.executionId! } });
      if (reply.statusCode !== 409 || reply.json().code !== 'CONFIRMATION_REQUIRED') throw new Error(reply.body);
      yield { type: 'message', text: 'Please review the change.' };
    },
  };
  const app = createApp({ db, provider, registry });
  context.after(async () => { await app.close(); await rm(directory, { recursive: true, force: true }); });
  async function run(key: string, input: unknown) {
    const response = await app.inject({ method: 'POST', url: `/actions/companies.${key}/execute`, payload: { input } });
    assert.equal(response.statusCode, 200, response.body);
    return response.json().result;
  }
  async function propose(key: string, input: unknown) {
    const response = await app.inject({ method: 'POST', url: '/chat', payload: { message: JSON.stringify({ key, input }) } });
    const frames = response.body.trim().split('\n\n').map((frame) => JSON.parse(frame.slice(6)));
    const card = frames.at(-1).confirmations[0];
    assert.equal(card?.status, 'pending', response.body);
    const decide = async (decision: 'confirm' | 'cancel') => {
      const result = await app.inject({ method: 'POST', url: `/conversations/${frames[0].conversationId}/confirmations/${card.id}`, payload: { decision } });
      assert.equal(result.statusCode, 200, result.body);
      return result.json();
    };
    return { card, decide };
  }
  return { app, db, registry, run, propose };
}

test('M02 exposes ten catalog actions and persists cross-module account changes', async (context) => {
  const { app, db, registry, run, propose } = await setup(context);
  assert.equal(companiesModule.actions.length, 10);
  assert.deepEqual((await app.inject('/modules')).json().map((item: { key: string }) => item.key), ['contacts', 'companies', 'leads', 'opportunities', 'pipelines', 'tasks', 'notes', 'tags', 'smart_lists', 'custom_fields', 'conversations', 'sms', 'email', 'templates', 'campaigns', 'workflows', 'triggers', 'forms', 'surveys', 'calendars', 'appointments', 'availability', 'booking_pages', 'events', 'products', 'prices', 'quotes', 'invoices', 'payments', 'subscriptions', 'coupons', 'orders', 'refunds', 'tax_rules', 'websites', 'funnels', 'landing_pages', 'blogs', 'media_assets', 'courses', 'lessons', 'enrollments', 'communities', 'memberships', 'reviews', 'business_listings', 'support_tickets', 'users', 'teams', 'reports']);
  for (let i = 1; i <= 10; i++) assert.equal(registry.get('M02.A' + String(i).padStart(2, '0')).key, companiesModule.actions[i - 1]!.key);
  const company = await run('create', { name: 'Acme Corp', domain: 'ACME.test' });
  const companyId = company.id;
  assert.equal(company.domain, 'acme.test');
  assert.equal(company.manager, null);
  const link = { companyId, contactId: 'person-1' };
  assert.equal((await run('link_contact', link)).alreadyLinked, false);
  assert.equal((await run('link_contact', link)).alreadyLinked, true);
  assert.equal(await db.contactActivity.count({ where: { action: 'company_linked' } }), 1);
  assert.equal((await run('list_contacts', { companyId })).contacts[0].firstName, 'Sarah');
  assert.equal((await app.inject('/contacts/person-1')).json().companies[0].id, companyId);
  assert.equal((await run('search', { query: 'Acme Corp', contactId: 'person-1' })).total, 1);
  assert.equal((await run('update', { companyId, industry: 'Finance' })).industry, 'Finance');
  assert.equal((await run('assign_manager', { companyId, manager: 'Taylor Reed' })).manager.email, 'taylor@example.test');
  assert.equal((await run('get', { companyId })).manager.name, 'Taylor Reed');
  assert.equal((await run('search', { query: 'Taylor Reed' })).companies[0].contactCount, 1);
  const rejected = await propose('unlink_contact', link);
  assert.equal((await rejected.decide('cancel')).status, 'cancelled');
  assert.equal(await db.companyContact.count(), 1);
  const unlink = await propose('unlink_contact', link);
  assert.equal(unlink.card.preview.confirmLabel, 'Confirm unlink');
  assert.equal((await unlink.decide('confirm')).status, 'confirmed');
  assert.equal(await db.companyContact.count(), 0);
  assert.equal(await db.contact.count(), 2);
  await run('link_contact', link);
  const archive = await propose('archive', { companyId });
  assert.equal((await archive.decide('confirm')).status, 'confirmed');
  assert.equal((await run('search', {})).total, 0);
  assert.equal((await run('search', { includeArchived: true })).total, 1);
  assert.equal((await run('list_contacts', { companyId })).total, 1);
  assert.equal((await db.contact.findUniqueOrThrow({ where: { id: 'person-1' } })).archivedAt, null);
});

test('company merge checks membership changes, reconciles duplicate links and keeps target fields', async (context) => {
  const { db, run, propose } = await setup(context);
  const source = await run('create', { name: 'Acme', domain: 'acme.test', industry: 'Services' });
  const target = await run('create', { name: 'Acme Corp', industry: 'Software' });
  await run('assign_manager', { companyId: source.id, manager: 'taylor@example.test' });
  const input = { sourceCompanyId: source.id, targetCompanyId: target.id };
  const stale = await propose('merge', input);
  await run('link_contact', { companyId: source.id, contactId: 'person-1' });
  assert.equal((await stale.decide('confirm')).status, 'expired');
  await run('link_contact', { companyId: target.id, contactId: 'person-1' });
  await run('link_contact', { companyId: source.id, contactId: 'person-2' });
  const merge = await propose('merge', input);
  assert.equal(merge.card.preview.records[0].id, source.id);
  assert.equal(merge.card.preview.records[1].id, target.id);
  assert.equal((await merge.decide('confirm')).status, 'confirmed');
  assert.equal((await merge.decide('confirm')).status, 'confirmed');
  assert.equal((await run('get', { companyId: source.id })).mergedIntoId, target.id);
  const retained = await run('get', { companyId: target.id });
  assert.equal(retained.contactCount, 2);
  assert.equal(retained.managerId, 'manager');
  assert.equal(retained.industry, 'Software');
  assert.equal(retained.domain, 'acme.test');
  assert.equal(await db.companyContact.count(), 2);
  assert.equal(await db.contactActivity.count({ where: { action: 'company_merged' } }), 2);
  const list = await run('list_contacts', { companyId: target.id, limit: 1, offset: 1 });
  assert.equal(list.total, 2);
  assert.equal(list.contacts.length, 1);
});

test('invalid parameters, ambiguous managers and unapproved operations leave the database unchanged', async (context) => {
  const { db, registry } = await setup(context);
  const company = await db.company.create({ data: { name: 'Sandbox' } });
  const companyId = company.id;
  const run = (key: string, input: unknown) => registry.get('companies.' + key).execute(input, { db });
  await assert.rejects(run('update', { companyId }), /field/);
  await assert.rejects(run('create', { name: ' ' }), /invalid/i);
  await assert.rejects(run('get', { companyId: 'missing' }), /not found/);
  await assert.rejects(run('assign_manager', { companyId, manager: 'inactive' }), /active/i);
  await db.user.create({ data: { name: 'Taylor Reed', email: 'other@example.test' } });
  await assert.rejects(run('assign_manager', { companyId, manager: 'Taylor Reed' }), /multiple/i);
  await assert.rejects(run('archive', { companyId }), /confirmation/i);
  await assert.rejects(run('merge', { sourceCompanyId: companyId, targetCompanyId: companyId }), /confirmation/i);
  await assert.rejects(run('link_contact', { companyId, contactId: 'missing' }), /not found/);
  assert.equal(await db.companyContact.count(), 0);
  assert.equal((await db.company.findUniqueOrThrow({ where: { id: companyId } })).managerId, null);
  assert.equal(await db.company.count(), 1);
});
