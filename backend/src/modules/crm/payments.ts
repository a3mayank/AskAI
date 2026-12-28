import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { iid, loadDocument } from './billing.ts';
import { currency, money } from './prices.ts';
import { getContact } from './contacts/contact.service.ts';

const action = operations('M29', 'payments');
const rid = z.strictObject({ requestId: name });
const pid = z.strictObject({ paymentId: name });
const allocation = pid.extend({ invoiceId: name });
const paymentStatus = z.enum(['succeeded', 'failed']);
const attempt = z.object({ id: name, requestId: name, reference: name, contactId: name, currency, amountMinor: money,
  allocatedMinor: z.int(), refundedMinor: z.int(), status: paymentStatus, failureReason: name.nullable(), receipt: z.string().nullable(), createdAt: z.string(), updatedAt: z.string() });
const request = z.object({ id: name, invoiceId: name, amountMinor: money, status: z.enum(['open', 'cancelled', 'paid']), updatedAt: z.string() });
const payment = attempt.extend({ allocations: z.array(z.object({ id: name, invoiceId: name, amountMinor: money })) });
const record = rid.extend({ reference: name.describe('Unique simulated attempt ID, reused on retries. Never supply card or bank credentials.'),
  amountMinor: money, status: paymentStatus, failureReason: name.optional() });
const assign = allocation.extend({ amountMinor: money });
async function getRequest(tx: Tx, requestId: string) {
  return requireRecord(await tx.paymentRequest.findUnique({ where: { id: requestId } }), 'Payment request not found');
}
async function get(tx: Tx, paymentId: string, success = false) {
  const row = requireRecord(await tx.simulatedPayment.findUnique({ where: { id: paymentId }, include: {
    allocations: { orderBy: { invoiceId: 'asc' } },
  } }), 'Payment not found');
  check(!success || row.status === 'succeeded', 'Use a successful simulated payment');
  return row;
}
async function open(tx: Tx, requestId: string) {
  const row = await getRequest(tx, requestId);
  check(row.status === 'open', 'Payment request is no longer open');
  const bill = await loadDocument(tx, 'invoice', row.invoiceId, 'issued');
  return { row, bill };
}
async function prepare(tx: Tx, data: z.output<typeof record>) {
  const { row, bill } = await open(tx, data.requestId);
  await getContact(tx, bill.contactId, true);
  check(data.amountMinor === row.amountMinor && data.amountMinor <= bill.totalMinor - bill.paidMinor, 'Match the open request amount and outstanding balance');
  check(data.status === 'failed' ? !!data.failureReason : !data.failureReason, 'Only failed attempts require a failure reason');
  return { row, bill };
}
async function spendable(tx: Tx, row: { id: string; status: string; amountMinor: number; allocatedMinor: number; refundedMinor: number }) {
  if (row.status !== 'succeeded') return 0;
  const held = await tx.crmRefund.aggregate({ where: { paymentId: row.id, status: { in: ['pending', 'approved'] } }, _sum: { amountMinor: true } });
  return row.amountMinor - row.allocatedMinor - row.refundedMinor - (held._sum.amountMinor ?? 0);
}
async function allocationState(tx: Tx, data: z.output<typeof allocation>, remove: boolean, amount = 0) {
  const source = await get(tx, data.paymentId, true);
  const bill = await loadDocument(tx, 'invoice', data.invoiceId);
  check(source.contactId === bill.contactId && source.currency === bill.currency, 'Contact and currency must match');
  const existing = source.allocations.find(item => item.invoiceId === bill.id);
  if (remove) check(!!existing && ['issued', 'paid'].includes(bill.status), 'No allocation to reverse');
  else {
    check(bill.status === 'issued', 'Choose an issued invoice with a balance');
    check(amount <= await spendable(tx, source), 'Payment has insufficient unapplied funds');
    check(amount <= bill.totalMinor - bill.paidMinor, 'Allocation exceeds invoice balance');
  }
  return { source, bill, existing };
}
async function apply(tx: Tx, data: z.output<typeof allocation>, amount: number | null) {
  const { source, bill, existing } = await allocationState(tx, data, amount === null, amount ?? 0);
  const delta = amount ?? -existing!.amountMinor;
  if (amount === null) await tx.paymentAllocation.delete({ where: { id: existing!.id } });
  else await tx.paymentAllocation.upsert({ where: { paymentId_invoiceId: { paymentId: source.id, invoiceId: bill.id } },
    create: { paymentId: source.id, invoiceId: bill.id, amountMinor: amount }, update: { amountMinor: { increment: amount } } });
  await tx.simulatedPayment.update({ where: { id: source.id, allocatedMinor: source.allocatedMinor, refundedMinor: source.refundedMinor }, data: { allocatedMinor: { increment: delta } } });
  const paidMinor = bill.paidMinor + delta;
  await tx.billingDocument.update({ where: { id: bill.id, status: bill.status, paidMinor: bill.paidMinor },
    data: { paidMinor, status: paidMinor === bill.totalMinor ? 'paid' : 'issued' } });
  await tx.paymentRequest.updateMany({ where: { invoiceId: bill.id, status: 'open', amountMinor: { gt: bill.totalMinor - paidMinor } },
    data: { status: 'cancelled' } });
  return get(tx, source.id);
}
async function preview(tx: Tx, data: z.output<typeof allocation>, amount: number | null) {
  const { bill, source, existing } = await allocationState(tx, data, amount === null, amount ?? 0);
  const label = amount === null ? 'Remove allocation' : 'Allocate payment';
  const amountMinor = amount ?? existing!.amountMinor;
  const info = reviewRecord(bill, label, source.reference + ' · ' + source.currency + ' ' + amountMinor +
    ' minor units · invoice ' + bill.name + ' · contact ' + bill.contactId, label,
    amount === null ? 'Reopen the balance without a refund.' : 'Apply local payment credit.', [source.id, bill.contactId]);
  return { ...info, records: [...info.records, { id: source.id, label: 'Payment', name: source.reference, updatedAt: source.updatedAt.toISOString() }] };
}

export const paymentsModule: BusinessModule = {
  id: 'M29', key: 'payments', name: 'Payments', description: 'Local payment requests, simulated outcomes, allocations, failures and receipts. Never use real payment credentials.',
  actions: [
    action(1, 'create_request', 'Create payment request', 'Create a simulated request for part or all of an issued invoice. One open request per invoice. No external collection.',
      iid.extend({ amountMinor: money.optional() }), request, async (tx, input) => {
        const bill = await loadDocument(tx, 'invoice', input.invoiceId, 'issued');
        await getContact(tx, bill.contactId, true);
        const balance = bill.totalMinor - bill.paidMinor;
        const amountMinor = input.amountMinor ?? balance;
        check(amountMinor <= balance, 'Request exceeds invoice balance');
        check(!await tx.paymentRequest.findFirst({ where: { invoiceId: bill.id, status: 'open' } }), 'Use the existing open payment request or cancel it');
        return tx.paymentRequest.create({ data: { invoiceId: bill.id, amountMinor } });
      }),
    action(2, 'get_request', 'Get payment request', 'Read a payment request, invoice identity and past simulation attempts.',
      rid, request.extend({ currency, contactId: name, attempts: z.array(attempt) }), async (tx, input) => {
        const row = await getRequest(tx, input.requestId);
        const bill = await loadDocument(tx, 'invoice', row.invoiceId);
        return { ...row, currency: bill.currency, contactId: bill.contactId,
          attempts: await tx.simulatedPayment.findMany({ where: input, orderBy: { createdAt: 'desc' } }) };
      }),
    action(3, 'cancel_request', 'Cancel unpaid payment request', 'Cancel an open request after approval. Failed attempts remain in history.',
      rid, request, async (tx, data) => {
        await open(tx, data.requestId);
        return tx.paymentRequest.update({ where: { id: data.requestId, status: 'open' }, data: { status: 'cancelled' } });
      }, async (tx, data) => {
        const { row, bill } = await open(tx, data.requestId);
        return reviewRecord({ ...row, name: bill.name }, 'Cancel payment request', 'Cancel ' + bill.currency + ' ' + row.amountMinor +
          ' minor units on ' + bill.name + '?', 'Cancel request', 'Request cancelled.', [bill.id]);
      }),
    action(4, 'record', 'Record simulated payment', 'After approval record a failed or successful local payment matching the request. A success is unapplied until allocated. Use a unique reference per attempt.',
      record, attempt, async (tx, input) => {
        const previous = await tx.simulatedPayment.findUnique({ where: { reference: input.reference } });
        if (previous) {
          check(previous.requestId === input.requestId && previous.amountMinor === input.amountMinor && previous.status === input.status &&
            previous.failureReason === (input.failureReason ?? null), 'This payment reference already identifies a different attempt');
          return previous;
        }
        const { row, bill } = await prepare(tx, input);
        if (input.status === 'succeeded') await tx.paymentRequest.update({ where: { id: row.id, status: 'open' }, data: { status: 'paid' } });
        return tx.simulatedPayment.create({ data: { ...input, contactId: bill.contactId, currency: bill.currency } });
      }, async (tx, input) => {
        const { row, bill } = await prepare(tx, input);
        return reviewRecord({ ...row, name: bill.name }, 'Record simulated payment',
          [input.status, input.reference, bill.currency, row.amountMinor, 'minor units', input.failureReason ?? '', 'for', bill.contactId].join(' '),
          'Record simulation', 'Record a local attempt only. No charge.', [bill.id]);
      }),
    action(5, 'get', 'Get payment details', 'Read a payment, its allocations and remaining credit.',
      pid, payment.extend({ availableMinor: z.int() }), async (tx, data) => {
        const row = await get(tx, data.paymentId);
        return { ...row, availableMinor: await spendable(tx, row) };
      }),
    action(6, 'search', 'Search payments', 'Find attempts by reference, request, contact, allocated invoice, currency or status.',
      z.strictObject({ ...page, query: name.optional(), requestId: name.optional(), invoiceId: name.optional(),
        contactId: name.optional(), currency: currency.optional(), status: paymentStatus.optional() }),
      z.object({ total: z.int(), items: z.array(payment) }), async (tx, { offset, limit, query, invoiceId, ...filters }) => {
        const where = { ...filters, reference: { contains: query }, allocations: invoiceId ? { some: { invoiceId } } : undefined };
        return { total: await tx.simulatedPayment.count({ where }), items: await tx.simulatedPayment.findMany({ where, include: { allocations: true },
          skip: offset, take: limit, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }) };
      }),
    action(7, 'allocate', 'Allocate payment to invoice', 'After approval apply a positive portion of received credit to an issued invoice for the same contact and currency.',
      assign, payment, (tx, data) => apply(tx, data, data.amountMinor), (tx, data) => preview(tx, data, data.amountMinor)),
    action(8, 'remove_allocation', 'Remove payment allocation', 'After approval remove the entire allocation between a payment and invoice. Restore credit without issuing a refund.',
      allocation, payment, (tx, data) => apply(tx, data, null), (tx, data) => preview(tx, data, null)),
    action(9, 'receipt', 'Generate payment receipt', 'Generate a stable local receipt for a successful simulated payment. This records funds received, independent of allocation.',
      pid, attempt, async (tx, data) => {
        const row = await get(tx, data.paymentId, true);
        if (row.receipt) return row;
        const receipt = ['Simulated receipt ' + row.id, 'Reference ' + row.reference, 'Contact ' + row.contactId,
          row.currency + ' ' + row.amountMinor + ' minor units', row.createdAt.toISOString()].join('\n');
        return tx.simulatedPayment.update({ where: { id: row.id }, data: { receipt } });
      }),
    action(10, 'failure', 'Get payment failure details', 'Inspect the simulated failure reason and whether the request remains open for another attempt.',
      pid, z.object({ paymentId: name, requestId: name, failureReason: name, retryable: z.boolean() }), async (tx, data) => {
        const row = await get(tx, data.paymentId);
        check(row.status === 'failed' && !!row.failureReason, 'Select a failed payment attempt');
        const request = await getRequest(tx, row.requestId);
        return { paymentId: row.id, requestId: row.requestId, failureReason: row.failureReason, retryable: request.status === 'open' };
      }),
  ],
};
