import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, date, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { product } from './products.ts';
import { currency, money, price } from './prices.ts';
import { getContact } from './contacts/contact.service.ts';

const quote = operations('M27', 'quotes');
const invoice = operations('M28', 'invoices');
const qid = z.strictObject({ quoteId: name });
export const iid = z.strictObject({ invoiceId: name });
const notes = z.string().trim().max(3000);
const create = z.strictObject({ name, contactId: name, currency, notes: notes.optional() });
const quantity = z.int().min(1).max(1000000);
const discountBps = z.int().min(0).max(9999).describe('Basis points: 1000 is 10 percent. Zero removes the discount.');
const item = z.strictObject({ productId: name, variantId: name.optional(), priceId: name.optional(), quantity });
const line = z.object({ id: name, productId: name, variantId: name.nullable(), priceId: name, name,
  sku: z.string().nullable(), quantity, amountMinor: money, currency, subtotalMinor: money });
const lines = z.array(line).max(100);
const status = z.enum(['draft', 'sent', 'accepted', 'converted', 'issued', 'paid', 'void']);
const document = z.object({ id: name, kind: z.enum(['quote', 'invoice']), name, contactId: name, currency, status,
  lines, notes, discountBps, totalMinor: z.int(), paidMinor: z.int(), quoteId: name.nullable(), updatedAt: z.string(),
  expiresAt: z.string().nullable(), sentAt: z.string().nullable(), acceptedAt: z.string().nullable(), dueAt: z.string().nullable(),
  issuedAt: z.string().nullable(), voidedAt: z.string().nullable(), lastReminderAt: z.string().nullable(), reminders: z.int() });
const filters = z.strictObject({ ...page, query: name.optional(), status: status.optional(), contactId: name.optional(), currency: currency.optional() });
const results = z.object({ total: z.int(), items: z.array(document) });
type Kind = 'quote' | 'invoice';
type Line = z.output<typeof line>;
export async function loadDocument(tx: Tx, kind: Kind, id: string, state?: string) {
  const row = requireRecord(await tx.billingDocument.findFirst({ where: { kind, id } }), 'Requested ' + kind + ' not found');
  check(!state || row.status === state, 'Expected ' + state + ' ' + kind + ', found ' + row.status);
  return { ...row, lines: lines.parse(row.lines) };
}
type Row = Awaited<ReturnType<typeof loadDocument>>;
async function draft(tx: Tx, kind: Kind, input: z.output<typeof create>) {
  await getContact(tx, input.contactId, true);
  return tx.billingDocument.create({ data: { ...input, kind, lines: [] } });
}
async function search(tx: Tx, kind: Kind, input: z.output<typeof filters>, overdue = false) {
  const { offset, limit, query, ...other } = input;
  const where = { ...other, kind, OR: query ? [{ name: { contains: query } }, { id: query }] : undefined,
    ...(overdue ? { status: 'issued', dueAt: { lt: new Date() } } : {}) };
  return { total: await tx.billingDocument.count({ where }), items: await tx.billingDocument.findMany({ where,
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: limit, skip: offset }) };
}
async function snapshot(tx: Tx, row: Row, input: z.output<typeof item>) {
  const entry = await product(tx, input.productId);
  const variant = input.variantId ? requireRecord(entry.variants.find(v => v.id === input.variantId && v.active) ?? null, 'Active variant not found') : null;
  const label = variant ? entry.name + ' / ' + variant.name : entry.name;
  const selected = input.priceId ? await price(tx, input.priceId) : requireRecord(await tx.catalogPrice.findFirst({
    where: { productId: entry.id, isDefault: true, archivedAt: null } }), 'Set a default or supply priceId');
  check(selected.productId === entry.id && selected.currency === row.currency, 'Use a price on this product in ' + row.currency);
  check(selected.interval === 'once', 'Use a one-time price for purchase documents');
  return { id: randomUUID(), productId: entry.id, variantId: variant?.id ?? null, priceId: selected.id,
    name: label, sku: (variant ?? entry).sku, quantity: input.quantity, amountMinor: selected.amountMinor,
    currency: row.currency, subtotalMinor: selected.amountMinor * input.quantity };
}
function total(items: Line[], discount: number) {
  const subtotal = items.reduce((sum, part) => sum + part.subtotalMinor, 0);
  check(items.length <= 100 && subtotal <= 2_000_000_000, 'Limit drafts to 100 lines and 2 billion minor units');
  const value = Math.round(subtotal * (10000 - discount) / 10000);
  check(!items.length || value > 0, 'Discount would round the total to zero');
  return value;
}
function save(tx: Tx, row: Row, items: Line[], discount = row.discountBps) {
  return tx.billingDocument.update({ where: { id: row.id, status: 'draft' }, data: {
    lines: items, discountBps: discount, totalMinor: total(items, discount),
  } });
}
async function add(tx: Tx, kind: Kind, id: string, data: z.output<typeof item>) {
  const row = await loadDocument(tx, kind, id, 'draft');
  return save(tx, row, [...row.lines, await snapshot(tx, row, data)]);
}
async function prepare(tx: Tx, kind: Kind, id: string, state: string) {
  const row = await loadDocument(tx, kind, id, state);
  await getContact(tx, row.contactId, true);
  check(row.lines.length > 0 && row.totalMinor === total(row.lines, row.discountBps), 'Review the document lines and total');
  if (kind === 'quote') check(!row.expiresAt || row.expiresAt.getTime() > Date.now(), 'Quote expired');
  if (kind === 'invoice' && state === 'draft') check(!!row.dueAt && row.dueAt.getTime() > Date.now(), 'Set a future invoice due date');
  return row;
}
function review(row: Row, title: string, effect: string) {
  const amount = row.currency + ' ' + (row.totalMinor - row.paidMinor) + ' minor units';
  const when = row.dueAt ?? row.expiresAt;
  return reviewRecord(row, title, row.name + ' · Contact ' + row.contactId + ' · ' + amount +
    (when ? ' · ' + when.toISOString() : '') + '. ' + effect, title, effect, [row.contactId]);
}
export const quotesModule: BusinessModule = {
  id: 'M27', key: 'quotes', name: 'Quotes', description: 'Prepare proposed purchases, simulate customer decisions and convert accepted quotes.',
  actions: [
    quote(1, 'create', 'Create quote', 'Start a draft quote for a CRM contact in a single currency.', create, document, (tx, input) => draft(tx, 'quote', input)),
    quote(2, 'get', 'Get quote details', 'Read a quote with its line snapshots and any converted invoice ID.', qid,
      document.extend({ invoiceId: name.nullable() }), async (tx, data) => {
        const row = await loadDocument(tx, 'quote', data.quoteId);
        const linked = await tx.billingDocument.findUnique({ where: { quoteId: row.id } });
        return { ...row, invoiceId: linked?.id ?? null };
      }),
    quote(3, 'search', 'Search quotes', 'Filter proposed purchases by contact, status, currency, name or exact ID.', filters, results,
      (tx, data) => search(tx, 'quote', data)),
    quote(4, 'add_line', 'Add quote line item', 'Add a priced product or variant. Snapshot a one-time price, using the product default when priceId is omitted.',
      qid.extend(item.shape), document, (tx, data) => add(tx, 'quote', data.quoteId, data)),
    quote(5, 'update_line', 'Update quote line item', 'Set a draft line quantity or explicitly choose another price. Quantity alone preserves the original unit cost.',
      qid.extend({ lineId: name, quantity: quantity.optional(), priceId: name.optional() }), document, async (tx, data) => {
        const row = await loadDocument(tx, 'quote', data.quoteId, 'draft');
        const part = requireRecord(row.lines.find(part => part.id === data.lineId) ?? null, 'Quote line not found');
        check(!!data.quantity || !!data.priceId, 'Change the quantity or price');
        const units = data.quantity ?? part.quantity;
        if (data.priceId) {
          const next = await snapshot(tx, row, { productId: part.productId, variantId: part.variantId ?? undefined, priceId: data.priceId, quantity: units });
          Object.assign(part, { ...next, id: data.lineId });
        } else {
          part.quantity = units;
          part.subtotalMinor = part.amountMinor * units;
        }
        return save(tx, row, row.lines);
      }),
    quote(6, 'set_expiry', 'Set quote expiry', 'Set a future expiry with an explicit offset, or null to clear a draft deadline.',
      qid.extend({ expiresAt: date.nullable() }), document, async (tx, data) => {
        const row = await loadDocument(tx, 'quote', data.quoteId, 'draft');
        check(!data.expiresAt || Date.parse(data.expiresAt) > Date.now(), 'Choose a future expiry');
        return tx.billingDocument.update({ where: { id: row.id }, data: { expiresAt: data.expiresAt ? new Date(data.expiresAt) : null } });
      }),
    quote(7, 'apply_discount', 'Apply quote discount', 'Set a discount in basis points, rounded once on the subtotal. Zero removes it.',
      qid.extend({ discountBps }), document, async (tx, data) => {
        const row = await loadDocument(tx, 'quote', data.quoteId, 'draft');
        return save(tx, row, row.lines, data.discountBps);
      }),
    quote(8, 'send', 'Send quote for acceptance', 'Simulate sending a nonempty active draft after approval. No external message.',
      qid, document, async (tx, data) => {
        const row = await prepare(tx, 'quote', data.quoteId, 'draft');
        return tx.billingDocument.update({ where: { id: row.id, status: 'draft' }, data: { status: 'sent', sentAt: new Date() } });
      }, async (tx, data) => review(await prepare(tx, 'quote', data.quoteId, 'draft'), 'Send quote', 'Local dispatch only.')),
    quote(9, 'accept', 'Record quote acceptance', 'Record explicit simulated customer acceptance of an unexpired sent quote after confirmation.',
      qid, document, async (tx, data) => {
        const row = await prepare(tx, 'quote', data.quoteId, 'sent');
        return tx.billingDocument.update({ where: { id: row.id, status: 'sent' }, data: { status: 'accepted', acceptedAt: new Date() } });
      }, async (tx, data) => review(await prepare(tx, 'quote', data.quoteId, 'sent'), 'Record acceptance', 'Simulate customer acceptance.')),
    quote(10, 'convert', 'Convert accepted quote to invoice', 'Create exactly one linked draft invoice with frozen terms and discount. Retries return that invoice.',
      qid, document, async (tx, data) => {
        const row = await loadDocument(tx, 'quote', data.quoteId);
        if (row.status === 'converted') return tx.billingDocument.findUniqueOrThrow({ where: { quoteId: row.id } });
        check(row.status === 'accepted', 'Obtain acceptance before converting');
        await getContact(tx, row.contactId, true);
        await tx.billingDocument.update({ where: { id: row.id, status: 'accepted' }, data: { status: 'converted' } });
        return tx.billingDocument.create({ data: { kind: 'invoice', name: row.name, contactId: row.contactId, currency: row.currency,
          notes: row.notes, lines: row.lines, discountBps: row.discountBps, totalMinor: row.totalMinor, quoteId: row.id } });
      }),
  ],
};

async function collectible(tx: Tx, invoiceId: string, voiding = false) {
  const row = await loadDocument(tx, 'invoice', invoiceId, 'issued');
  if (voiding) {
    check(row.paidMinor === 0, 'Cannot void an invoice with payments applied');
    check(!await tx.simulatedPayment.findFirst({ where: { request: { invoiceId }, status: 'succeeded' } }), 'This invoice has a successful payment request');
  } else await getContact(tx, row.contactId, true);
  return row;
}
export const invoicesModule: BusinessModule = {
  id: 'M28', key: 'invoices', name: 'Invoices', description: 'Create local invoice drafts, issue, remind, void and inspect balances.',
  actions: [
    invoice(1, 'create', 'Create invoice', 'Create a draft invoice for a contact. Set a due date and line items before issue.',
      create, document, (tx, data) => draft(tx, 'invoice', data)),
    invoice(2, 'get', 'Get invoice details', 'Read frozen lines, paid amount, balance, linked quote and payment requests.', iid,
      document.extend({ balanceMinor: z.int(), requests: z.array(z.object({ id: name, status: name, amountMinor: money })),
        allocations: z.array(z.object({ id: name, paymentId: name, amountMinor: money })) }), async (tx, data) => {
        const row = await loadDocument(tx, 'invoice', data.invoiceId);
        return { ...row, balanceMinor: row.status === 'void' ? 0 : row.totalMinor - row.paidMinor,
          requests: await tx.paymentRequest.findMany({ where: data }), allocations: await tx.paymentAllocation.findMany({ where: data }) };
      }),
    invoice(3, 'search', 'Search invoices', 'Find invoices by contact, status, currency, name or ID.', filters, results,
      (tx, data) => search(tx, 'invoice', data)),
    invoice(4, 'add_line', 'Add invoice line item', 'Snapshot an active one-time product price on an independent draft invoice.',
      iid.extend(item.shape), document, async (tx, input) => {
        const row = await loadDocument(tx, 'invoice', input.invoiceId, 'draft');
        check(!row.quoteId, 'Keep accepted quote lines unchanged');
        return add(tx, 'invoice', row.id, input);
      }),
    invoice(5, 'update', 'Update draft invoice', 'Edit draft invoice name, notes or replace all independently drafted lines. Use an empty array to clear lines.',
      iid.extend({ name: name.optional(), notes: notes.optional(), items: z.array(item).max(100).optional() }), document,
      async (tx, { invoiceId, items, ...changes }) => {
        const row = await loadDocument(tx, 'invoice', invoiceId, 'draft');
        check(!!items || Object.keys(changes).length > 0, 'Provide draft changes');
        if (items) {
          check(!row.quoteId, 'Keep accepted quote lines unchanged');
          const next: Line[] = [];
          for (const input of items) next.push(await snapshot(tx, row, input));
          await save(tx, row, next);
        }
        return tx.billingDocument.update({ where: { id: row.id }, data: { ...changes, updatedAt: new Date() } });
      }),
    invoice(6, 'set_due_date', 'Set invoice due date', 'Choose a future draft deadline including timezone offset.',
      iid.extend({ dueAt: date }), document, async (tx, data) => {
        const row = await loadDocument(tx, 'invoice', data.invoiceId, 'draft');
        check(Date.parse(data.dueAt) > Date.now(), 'Choose a future due date');
        return tx.billingDocument.update({ where: { id: row.id }, data: { dueAt: new Date(data.dueAt) } });
      }),
    invoice(7, 'issue', 'Issue invoice', 'Approve and freeze a nonempty draft with a valid future due date. No external delivery.', iid, document,
      async (tx, data) => {
        const row = await prepare(tx, 'invoice', data.invoiceId, 'draft');
        return tx.billingDocument.update({ where: { id: row.id, status: 'draft' }, data: { status: 'issued', issuedAt: new Date() } });
      }, async (tx, data) => review(await prepare(tx, 'invoice', data.invoiceId, 'draft'), 'Issue invoice', 'Issue locally and lock the draft.')),
    invoice(8, 'remind', 'Send invoice reminder', 'Simulate one reminder for an outstanding issued invoice after approval.',
      iid, document, async (tx, data) => {
        const row = await collectible(tx, data.invoiceId);
        return tx.billingDocument.update({ where: { id: row.id }, data: { lastReminderAt: new Date(), reminders: { increment: 1 } } });
      }, async (tx, data) => review(await collectible(tx, data.invoiceId), 'Send reminder', 'Simulate one reminder.')),
    invoice(9, 'void', 'Void unpaid invoice', 'Void an issued invoice after approval and cancel its open requests. Preserve history.',
      iid, document, async (tx, data) => {
        const row = await collectible(tx, data.invoiceId, true);
        await tx.paymentRequest.updateMany({ where: { invoiceId: row.id, status: 'open' }, data: { status: 'cancelled' } });
        return tx.billingDocument.update({ where: { id: row.id, status: 'issued', paidMinor: 0 }, data: { status: 'void', voidedAt: new Date() } });
      }, async (tx, data) => review(await collectible(tx, data.invoiceId, true), 'Void invoice', 'Cancel all open requests and permanently void this invoice.')),
    invoice(10, 'overdue', 'List overdue invoices', 'Only issued outstanding invoices strictly past due. Filter by contact and currency.',
      filters.omit({ status: true }), results, (tx, input) => search(tx, 'invoice', input, true)),
  ],
};
