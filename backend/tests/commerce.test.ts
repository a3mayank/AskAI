import type { AgentProvider } from '@ask-ai/agent/types';
import { createApp } from '../src/app.ts';
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';

async function setup(t: TestContext) {
  const { directory, db } = await testDatabase();
  let app: ReturnType<typeof createApp> | undefined;
  t.after(async () => {
    if (app) await app.close();
    else await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  const registry = createActionRegistry();
  const run = (key: string, input: unknown, confirmed = false) => registry.get(key).execute(input, { db, confirmed });
  const { id: contactId } = await db.contact.create({ data: { firstName: 'Ari' } });
  const { id: productId } = await run('products.create', { name: 'Notebook', sku: 'book', quantity: 15 }) as { id: string };
  const { id: priceId } = await run('prices.create', { productId, name: 'Standard', amountMinor: 1250, currency: 'USD' }) as { id: string };
  function attach(provider: AgentProvider) {
    app = createApp({ db, registry, provider });
    return app;
  }
  return { run, db, contactId, productId, priceId, attach };
}
const later = () => new Date(Date.now() + 86400000 * 7).toISOString();
const approval = { code: 'CONFIRMATION_REQUIRED' };
type ID = { id: string };
type Document = ID & { status: string; lines: (ID & { amountMinor: number })[]; totalMinor: number; balanceMinor: number; paidMinor: number };
type List = { total: number };
type Attempt = ID & { status: string; receipt: string; availableMinor: number; allocatedMinor: number };

test('M25 and M26 validate SKU ownership, inventory, recurring terms, defaults and retirement', async t => {
  const { run, productId, priceId } = await setup(t);
  const key = { productId };
  await run('products.update', { ...key, description: 'Hardbound' });
  const { id: variantId } = await run('products.add_variant', { ...key, name: 'Blue', sku: 'blue' }) as ID;
  const option = { ...key, variantId };
  await assert.rejects(run('products.create', { name: 'Duplicate', sku: 'Blue' }));
  await assert.rejects(run('products.set_sku', { ...option, sku: 'book' }));
  await run('products.set_sku', { ...option, sku: 'book-blue' });
  await run('products.set_inventory', { ...option, quantity: 4 });
  assert.equal((await run('products.search', { query: 'BOOK-BLUE' }) as List).total, 1);
  assert.equal((await run('products.get', key) as { quantity: number }).quantity, 15);
  const available = async () => (await run('products.availability', { ...option, requested: 3 }) as { available: boolean }).available;
  assert.ok(await available());
  await run('products.update_variant', { ...option, name: 'Navy', active: false });
  assert.equal(await available(), false);
  const { id } = await run('prices.create', { ...key, name: 'Access', amountMinor: 500, currency: 'USD' }) as ID;
  const other = { priceId: id };
  await run('prices.rename', { ...other, name: 'Membership' });
  await run('prices.set_amount', { ...other, amountMinor: 490 });
  await assert.rejects(run('prices.set_currency', { ...other, currency: 'ZZZ' }));
  await run('prices.set_currency', { ...other, currency: 'EUR' });
  await assert.rejects(run('prices.set_trial', { ...other, trialDays: 3 }));
  await run('prices.set_interval', { ...other, interval: 'month' });
  await run('prices.set_trial', { ...other, trialDays: 14 });
  await assert.rejects(run('prices.set_interval', { ...other, interval: 'once' }));
  await run('prices.set_default', other);
  assert.equal((await run('prices.get', { priceId }) as { isDefault: boolean }).isDefault, false);
  await assert.rejects(run('prices.archive', other, true));
  await assert.rejects(run('prices.archive', { priceId }), approval);
  await run('prices.archive', { priceId }, true);
  assert.equal((await run('prices.list', key) as List).total, 1);
  await assert.rejects(run('products.archive', key), approval);
  await run('products.archive', key, true);
  assert.equal((await run('prices.list', key) as List).total, 0);
  await assert.rejects(run('products.set_inventory', { ...key, quantity: 9 }));
});

test('M27 and M28 preserve approved terms through price edits, conversion retries, issue and void', async t => {
  const { db, run, productId, priceId, contactId } = await setup(t);
  const customer = { contactId, currency: 'USD', name: 'School kit' };
  const { id: quoteId } = await run('quotes.create', customer) as ID;
  const quote = { quoteId };
  await assert.rejects(run('quotes.send', quote, true));
  const draft = await run('quotes.add_line', { quoteId, productId, quantity: 2 }) as Document;
  await run('prices.set_amount', { priceId, amountMinor: 500 });
  await run('quotes.update_line', { quoteId, lineId: draft.lines[0]!.id, quantity: 3 });
  await run('quotes.set_expiry', { quoteId, expiresAt: later() });
  await run('quotes.apply_discount', { quoteId, discountBps: 1000 });
  assert.equal((await run('quotes.get', quote) as Document).totalMinor, 3375);
  assert.equal((await run('quotes.search', { contactId }) as List).total, 1);
  await assert.rejects(run('quotes.convert', quote));
  await assert.rejects(run('quotes.send', quote), approval);
  await run('quotes.send', quote, true);
  await assert.rejects(run('quotes.apply_discount', { quoteId, discountBps: 100 }));
  await assert.rejects(run('quotes.accept', quote), approval);
  await run('quotes.accept', quote, true);
  const converted = await run('quotes.convert', quote) as Document;
  assert.equal(converted.totalMinor, 3375);
  assert.equal((await run('quotes.convert', quote) as ID).id, converted.id);
  assert.equal((await run('invoices.search', { contactId }) as List).total, 1);
  await assert.rejects(run('invoices.add_line', { invoiceId: converted.id, productId, quantity: 1 }));
  const { id: invoiceId } = await run('invoices.create', customer) as ID;
  const bill = { invoiceId };
  await run('invoices.add_line', { ...bill, productId, quantity: 3 });
  await run('invoices.update', { ...bill, notes: 'Replacement lines', items: [{ productId, quantity: 1 }] });
  await assert.rejects(run('invoices.issue', bill, true));
  await run('invoices.set_due_date', { ...bill, dueAt: later() });
  await assert.rejects(run('invoices.issue', bill), approval);
  await run('invoices.issue', bill, true);
  await assert.rejects(run('invoices.update', { ...bill, name: 'Late edit' }));
  await assert.rejects(run('invoices.remind', bill), approval);
  await run('invoices.remind', bill, true);
  await db.billingDocument.update({ where: { id: invoiceId }, data: { dueAt: new Date(Date.now() - 10000) } });
  assert.equal((await run('invoices.overdue', {}) as List).total, 1);
  const request = await run('payments.create_request', bill) as ID;
  await assert.rejects(run('invoices.void', bill), approval);
  await run('invoices.void', bill, true);
  assert.equal((await run('invoices.overdue', {}) as List).total, 0);
  assert.equal((await run('payments.get_request', { requestId: request.id }) as Attempt).status, 'cancelled');
  assert.equal((await run('invoices.get', bill) as Document).balanceMinor, 0);
});

test('M29 tracks failed attempts, idempotent simulation, allocation reversals and settlement across the ledger', async t => {
  const { db, run, contactId, productId } = await setup(t);
  async function issue(contactId: string) {
    const { id: invoiceId } = await run('invoices.create', { name: 'Deposit', contactId, currency: 'USD' }) as ID;
    await run('invoices.add_line', { invoiceId, productId, quantity: 1 });
    await run('invoices.set_due_date', { invoiceId, dueAt: later() });
    await run('invoices.issue', { invoiceId }, true);
    return invoiceId;
  }
  const invoiceId = await issue(contactId);
  const otherId = await issue((await db.contact.create({ data: { firstName: 'Dia' } })).id);
  const bill = { invoiceId };
  const first = await run('payments.create_request', bill) as ID;
  await assert.rejects(run('payments.create_request', bill));
  await assert.rejects(run('payments.cancel_request', { requestId: first.id }), approval);
  await run('payments.cancel_request', { requestId: first.id }, true);
  const { id: requestId } = await run('payments.create_request', bill) as ID;
  const input = { requestId, reference: 'test-success', amountMinor: 1250, status: 'succeeded' };
  const failed = await run('payments.record', { ...input, reference: 'test-declined', status: 'failed', failureReason: 'Simulated decline' }, true) as ID;
  assert.equal((await run('payments.failure', { paymentId: failed.id }) as { retryable: boolean }).retryable, true);
  await assert.rejects(run('payments.receipt', { paymentId: failed.id }));
  await assert.rejects(run('payments.record', input), approval);
  await assert.rejects(run('payments.record', { ...input, amountMinor: 2000 }, true));
  const result = await run('payments.record', input, true) as Attempt;
  assert.deepEqual(await run('payments.record', input, true), result);
  await assert.rejects(run('payments.record', { ...input, reference: 'duplicate' }, true));
  const person = { paymentId: result.id };
  const key = { ...person, invoiceId };
  const allocate = { ...key, amountMinor: 250 };
  await assert.rejects(run('payments.allocate', allocate), approval);
  await assert.rejects(run('payments.allocate', { ...allocate, invoiceId: otherId }, true));
  await assert.rejects(run('payments.allocate', { ...allocate, paymentId: failed.id }, true));
  await run('payments.allocate', allocate, true);
  const get = async () => await run('invoices.get', bill) as Document;
  assert.equal((await get()).balanceMinor, 1000);
  await assert.rejects(run('invoices.void', bill, true));
  await assert.rejects(run('payments.allocate', { ...key, amountMinor: 1001 }, true));
  await run('payments.allocate', { ...key, amountMinor: 1000 }, true);
  assert.equal((await get()).status, 'paid');
  await assert.rejects(run('payments.remove_allocation', key), approval);
  await run('payments.remove_allocation', key, true);
  assert.equal((await get()).status, 'issued');
  assert.equal((await run('payments.get', person) as Attempt).availableMinor, 1250);
  await run('payments.allocate', { ...key, amountMinor: 1250 }, true);
  const receipt = await run('payments.receipt', person) as Attempt;
  assert.match(receipt.receipt, /test-success/);
  assert.deepEqual(await run('payments.receipt', person), receipt);
  assert.equal((await run('payments.search', { contactId }) as List).total, 2);
  assert.equal((await get()).balanceMinor, 0);
});

test('invoice approval uses the amount reviewed in chat, expires after editing and applies once on retry', async t => {
  const { run, db, attach, productId, contactId } = await setup(t);
  const { id: invoiceId } = await run('invoices.create', { contactId, currency: 'USD', name: 'Approval check' }) as ID;
  await run('invoices.add_line', { invoiceId, productId, quantity: 1 });
  await run('invoices.set_due_date', { invoiceId, dueAt: later() });
  const app = attach({
    async checkAvailability() { return { available: true, authenticated: true }; },
    async *execute(request) {
      const res = await app.inject({ method: 'POST', url: '/actions/invoices.issue/execute',
        headers: { 'x-ask-ai-execution': request.executionId! }, payload: { input: { invoiceId } } });
      assert.equal(res.statusCode, 409, res.body);
      yield { type: 'message', text: 'Review this invoice.' };
    },
  });
  async function propose() {
    const reply = await app.inject({ method: 'POST', url: '/chat', payload: { message: 'Issue Approval check' } });
    const frames = reply.body.trim().split('\n\n').map(frame => JSON.parse(frame.slice(6)));
    const card = frames.at(-1).confirmations[0];
    assert.equal(card.status, 'pending', reply.body);
    return { description: card.preview.description, decide: async (decision: 'confirm' | 'cancel') => {
      const res = await app.inject({ method: 'POST', url: '/conversations/' + frames[0].conversationId + '/confirmations/' + card.id, payload: { decision } });
      return res.json().status;
    } };
  }
  const stale = await propose();
  assert.match(stale.description, /1250/);
  await run('invoices.add_line', { invoiceId, productId, quantity: 1 });
  assert.equal(await stale.decide('confirm'), 'expired');
  const cancelled = await propose();
  assert.equal(await cancelled.decide('cancel'), 'cancelled');
  assert.equal((await db.billingDocument.findUniqueOrThrow({ where: { id: invoiceId } })).status, 'draft');
  const current = await propose();
  assert.match(current.description, /2500/);
  assert.equal(await current.decide('confirm'), 'confirmed');
  const issued = await db.billingDocument.findUniqueOrThrow({ where: { id: invoiceId } });
  assert.equal(issued.status, 'issued');
  assert.equal(await current.decide('confirm'), 'confirmed');
  assert.deepEqual(await db.billingDocument.findUniqueOrThrow({ where: { id: invoiceId } }), issued);
});
