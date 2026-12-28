import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { currency, money } from './prices.ts';

const action = operations('M33', 'refunds');
const key = z.strictObject({ refundId: name });
const state = z.enum(['pending', 'approved', 'rejected', 'executed']);
const reason = z.string().trim().min(1).max(500);
const details = z.object({ id: name, name, paymentId: name, contactId: name, currency, amountMinor: money, status: state, reason,
  decisionNote: reason.nullable(), executedAt: z.string().nullable(), updatedAt: z.string() });

async function balance(tx: Tx, paymentId: string, except?: string) {
  const source = requireRecord(await tx.simulatedPayment.findUnique({ where: { id: paymentId } }), 'Payment not found');
  check(source.status === 'succeeded', 'Select a successful simulated payment');
  const held = await tx.crmRefund.aggregate({ where: { paymentId, id: except ? { not: except } : undefined,
    status: { in: ['pending', 'approved'] } }, _sum: { amountMinor: true } });
  const reservedMinor = held._sum.amountMinor ?? 0;
  return { source, reservedMinor, availableMinor: source.amountMinor - source.allocatedMinor - source.refundedMinor - reservedMinor };
}
async function get(tx: Tx, id: string, expected?: string) {
  const row = requireRecord(await tx.crmRefund.findUnique({ where: { id } }), 'Refund not found');
  check(!expected || row.status === expected, 'Expected a ' + expected + ' refund');
  return row;
}
async function ready(tx: Tx, refundId: string, status: string) {
  const row = await get(tx, refundId, status);
  const { source, availableMinor } = await balance(tx, row.paymentId, row.id);
  check(row.amountMinor <= availableMinor, 'Insufficient refundable funds');
  return { row, source };
}
async function review(tx: Tx, refundId: string, execute: boolean) {
  const { row, source } = await ready(tx, refundId, execute ? 'approved' : 'pending');
  const title = execute ? 'Execute simulated refund' : 'Approve refund';
  return reviewRecord(row, title, source.reference + ' · ' + source.currency + ' ' + row.amountMinor + ' minor units · ' + row.reason +
    ' · contact ' + row.contactId, title, execute ? 'Local refund recorded.' : 'Approved. Execution is separate.', [source.id, row.contactId]);
}
export const refundsModule: BusinessModule = {
  id: 'M33', key: 'refunds', name: 'Refunds', description: 'Reserve unapplied local payment funds, review and execute simulated refunds.',
  actions: [
    action(1, 'create', 'Create refund request', 'Reserve unapplied funds on a successful local payment. Reverse invoice allocation separately before refunding applied funds.',
      z.strictObject({ paymentId: name, reason, amountMinor: money.optional() }), details, async (tx, data) => {
        const { source, availableMinor } = await balance(tx, data.paymentId);
        const amountMinor = data.amountMinor ?? availableMinor;
        check(amountMinor > 0 && amountMinor <= availableMinor, 'Choose an amount within the unapplied, unreserved balance');
        await tx.simulatedPayment.update({ where: { id: source.id }, data: { updatedAt: new Date() } });
        return tx.crmRefund.create({ data: { ...data, amountMinor, name: 'Refund ' + source.id, currency: source.currency, contactId: source.contactId } });
      }),
    action(2, 'get', 'Get refund request', 'Read local refund amount, reason and review history.', key, details, (tx, data) => get(tx, data.refundId)),
    action(3, 'search', 'Search refund requests', 'Find simulated refunds by reason, payment ID, contact or state.',
      z.strictObject({ ...page, query: name.optional(), paymentId: name.optional(), contactId: name.optional(), status: state.optional() }),
      z.object({ total: z.int(), items: z.array(details) }), async (tx, { limit, offset, query, ...filter }) => {
        const where = { ...filter, OR: query ? [{ reason: { contains: query } }, { paymentId: query }, { id: query }] : undefined };
        return { total: await tx.crmRefund.count({ where }), items: await tx.crmRefund.findMany({ where, skip: offset, take: limit,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }) };
      }),
    action(4, 'set_reason', 'Set refund reason', 'Edit the explanation of a pending request.', key.extend({ reason }), details,
      async (tx, input) => {
        await get(tx, input.refundId, 'pending');
        return tx.crmRefund.update({ where: { id: input.refundId, status: 'pending' }, data: { reason: input.reason } });
      }),
    action(5, 'set_amount', 'Set partial refund amount', 'Replace a pending refund with a positive amount in minor units.',
      key.extend({ amountMinor: money }), details, async (tx, data) => {
        const row = await get(tx, data.refundId, 'pending');
        const { availableMinor } = await balance(tx, row.paymentId, row.id);
        check(data.amountMinor <= availableMinor, 'Refund exceeds available amount');
        return tx.crmRefund.update({ where: { id: row.id, status: 'pending' }, data: { amountMinor: data.amountMinor } });
      }),
    action(6, 'balance', 'Check refundable balance', 'Show received, applied, refunded, reserved and available amounts of a payment.',
      z.strictObject({ paymentId: name }), z.object({ paymentId: name, currency, amountMinor: money, allocatedMinor: z.int(), refundedMinor: z.int(),
        reservedMinor: z.int(), availableMinor: z.int() }), async (tx, data) => {
        const { source, reservedMinor, availableMinor } = await balance(tx, data.paymentId);
        return { ...data, currency: source.currency, amountMinor: source.amountMinor, allocatedMinor: source.allocatedMinor,
          refundedMinor: source.refundedMinor, reservedMinor, availableMinor };
      }),
    action(7, 'approve', 'Approve refund request', 'Approve a pending simulated refund after review. Execute it separately.',
      key, details, async (tx, data) => {
        await ready(tx, data.refundId, 'pending');
        return tx.crmRefund.update({ where: { id: data.refundId, status: 'pending' }, data: { status: 'approved' } });
      }, (tx, data) => review(tx, data.refundId, false)),
    action(8, 'reject', 'Reject refund request', 'Decline a pending request with a reason and release the reservation.',
      key.extend({ decisionNote: reason }), details, async (tx, data) => {
        await get(tx, data.refundId, 'pending');
        return tx.crmRefund.update({ where: { id: data.refundId, status: 'pending' }, data: { status: 'rejected', decisionNote: data.decisionNote } });
      }),
    action(9, 'execute', 'Execute simulated refund', 'After confirmation record an approved refund exactly once. No banking or external gateway.',
      key, details, async (tx, data) => {
        const prior = await get(tx, data.refundId);
        if (prior.status === 'executed') return prior;
        const { row, source } = await ready(tx, data.refundId, 'approved');
        await tx.simulatedPayment.update({ where: { id: source.id, allocatedMinor: source.allocatedMinor, refundedMinor: source.refundedMinor },
          data: { refundedMinor: { increment: row.amountMinor } } });
        return tx.crmRefund.update({ where: { id: row.id, status: 'approved' }, data: { status: 'executed', executedAt: new Date() } });
      }, (tx, data) => review(tx, data.refundId, true)),
    action(10, 'status', 'Get refund execution status', 'Read the current decision, execution timestamp and simulated reference.',
      key, details.extend({ reference: name.nullable() }), async (tx, data) => {
        const row = await get(tx, data.refundId);
        return { ...row, reference: row.executedAt ? 'sim-refund-' + row.id : null };
      }),
  ],
};
