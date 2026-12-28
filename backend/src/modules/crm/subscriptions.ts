import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, date, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';
import { price, currency, money } from './prices.ts';
import { product } from './products.ts';

const action = operations('M30', 'subscriptions');
const key = z.strictObject({ subscriptionId: name });
const quantity = z.int().min(1).max(100000);
const status = z.enum(['active', 'paused', 'cancelled']);
const detail = z.object({ id: name, name, status, contactId: name, productId: name, priceId: name, amountMinor: money, currency,
  quantity, interval: z.enum(['day', 'week', 'month', 'year']), trialEndsAt: z.string().nullable(), startsAt: z.string(),
  pausedAt: z.string().nullable(), cancelledAt: z.string().nullable(), updatedAt: z.string() });

async function get(tx: Tx, id: string, edit = false) {
  const row = requireRecord(await tx.crmSubscription.findUnique({ where: { id } }), 'Subscription not found');
  check(!edit || row.status !== 'cancelled', 'Cancelled subscriptions are final');
  return row;
}
async function plan(tx: Tx, priceId: string, units: number, code?: string) {
  const row = await price(tx, priceId);
  await product(tx, row.productId);
  check(row.interval !== 'once', 'Select a recurring price');
  check(!code || code === row.currency, 'A plan change must preserve currency');
  check(row.amountMinor * units <= 2_000_000_000, 'Recurring total exceeds the billing limit');
  return { priceId, productId: row.productId, name: row.name, amountMinor: row.amountMinor, currency: row.currency, interval: row.interval, trialDays: row.trialDays };
}
type Row = Awaited<ReturnType<typeof get>>;
function nextPeriod(row: Row) {
  const now = Date.now();
  const anchor = row.trialEndsAt ?? row.startsAt;
  if (anchor.getTime() > now) return anchor;
  if (row.interval === 'day' || row.interval === 'week') {
    const span = (row.interval === 'day' ? 1 : 7) * 86400000;
    return new Date(anchor.getTime() + (Math.floor((now - anchor.getTime()) / span) + 1) * span);
  }
  const step = row.interval === 'year' ? 12 : 1;
  const today = new Date(now);
  const months = (today.getUTCFullYear() - anchor.getUTCFullYear()) * 12 + today.getUTCMonth() - anchor.getUTCMonth();
  for (let i = Math.floor(months / step); ; i++) {
    const start = new Date(anchor);
    start.setUTCMonth(anchor.getUTCMonth() + i * step, 1);
    const last = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    start.setUTCDate(Math.min(anchor.getUTCDate(), last));
    if (start.getTime() > now) return start;
  }
}
export const subscriptionsModule: BusinessModule = {
  id: 'M30', key: 'subscriptions', name: 'Subscriptions', description: 'Local recurring agreements, plan terms, trials and invoice estimates.',
  actions: [
    action(1, 'create', 'Create subscription', 'Start a synthetic recurring agreement for an active contact. Copy current price terms and trial. No automatic collection.',
      z.strictObject({ contactId: name, priceId: name, quantity: quantity.default(1) }), detail, async (tx, data) => {
        await getContact(tx, data.contactId, true);
        const { trialDays, ...terms } = await plan(tx, data.priceId, data.quantity);
        const startsAt = new Date();
        return tx.crmSubscription.create({ data: { ...data, ...terms, startsAt,
          trialEndsAt: trialDays ? new Date(startsAt.getTime() + trialDays * 86400000) : null } });
      }),
    action(2, 'get', 'Get subscription details', 'Read a recurring agreement, saved price and trial dates.', key, detail, (tx, data) => get(tx, data.subscriptionId)),
    action(3, 'search', 'Search subscriptions', 'Filter by label, contact, price or status.', z.strictObject({ ...page, query: name.optional(),
      contactId: name.optional(), priceId: name.optional(), status: status.optional() }), z.object({ total: z.int(), items: z.array(detail) }),
      async (tx, { query, limit, offset, ...filters }) => {
        const where = { ...filters, name: { contains: query } };
        return { total: await tx.crmSubscription.count({ where }), items: await tx.crmSubscription.findMany({ where, take: limit, skip: offset,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }) };
      }),
    action(4, 'change_plan', 'Change subscription plan', 'Replace terms with a same-currency recurring price for future periods. No repeat trial or proration.',
      key.extend({ priceId: name }), detail, async (tx, data) => {
        const row = await get(tx, data.subscriptionId, true);
        const { trialDays, ...terms } = await plan(tx, data.priceId, row.quantity, row.currency);
        return tx.crmSubscription.update({ where: { id: row.id }, data: terms });
      }),
    action(5, 'set_quantity', 'Update subscription quantity', 'Set positive units for future previews.', key.extend({ quantity }), detail,
      async (tx, data) => {
        const row = await get(tx, data.subscriptionId, true);
        check(row.amountMinor * data.quantity <= 2_000_000_000, 'Recurring total too large');
        return tx.crmSubscription.update({ where: { id: row.id }, data: { quantity: data.quantity } });
      }),
    action(6, 'set_trial_end', 'Set subscription trial end', 'Specify a future date with offset or null to end the trial now.',
      key.extend({ trialEndsAt: date.nullable() }), detail, async (tx, data) => {
        const row = await get(tx, data.subscriptionId, true);
        check(!data.trialEndsAt || Date.parse(data.trialEndsAt) > Date.now(), 'Use a future trial end');
        return tx.crmSubscription.update({ where: { id: row.id }, data: { trialEndsAt: data.trialEndsAt ? new Date(data.trialEndsAt) : null } });
      }),
    action(7, 'pause', 'Pause subscription', 'Suspend future simulated billing without changing the billing anchor.', key, detail,
      async (tx, data) => {
        const row = await get(tx, data.subscriptionId, true);
        check(row.status === 'active', 'Choose an active subscription');
        return tx.crmSubscription.update({ where: { id: row.id, status: 'active' }, data: { status: 'paused', pausedAt: new Date() } });
      }),
    action(8, 'resume', 'Resume subscription', 'Resume a paused agreement on its existing cycle.', key, detail, async (tx, data) => {
      const row = await get(tx, data.subscriptionId, true);
      check(row.status === 'paused', 'Choose a paused subscription');
      await getContact(tx, row.contactId, true);
      return tx.crmSubscription.update({ where: { id: row.id, status: 'paused' }, data: { status: 'active', pausedAt: null } });
    }),
    action(9, 'cancel', 'Cancel subscription', 'Permanently stop future simulated renewals after confirmation.', key, detail, async (tx, data) => {
      const row = await get(tx, data.subscriptionId, true);
      return tx.crmSubscription.update({ where: { id: row.id }, data: { status: 'cancelled', cancelledAt: new Date() } });
    }, async (tx, data) => {
      const row = await get(tx, data.subscriptionId, true);
      return reviewRecord(row, 'Cancel subscription', 'End ' + row.name + ' for ' + row.contactId + ' (' + row.quantity + ' units)?',
        'Cancel subscription', 'Future renewals stopped.', [row.contactId, row.priceId]);
    }),
    action(10, 'preview', 'Preview next subscription invoice', 'Show the next UTC billing boundary and amount. Paused and cancelled plans have no upcoming invoice. No ledger write.',
      key, z.object({ status, nextAt: z.string().nullable(), totalMinor: z.int(), currency, quantity }), async (tx, data) => {
        const row = await get(tx, data.subscriptionId);
        const live = row.status === 'active';
        return { status: row.status, nextAt: live ? nextPeriod(row) : null, totalMinor: live ? row.amountMinor * row.quantity : 0, currency: row.currency, quantity: row.quantity };
      }),
  ],
};
