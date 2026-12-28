import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, date, reviewRecord, type Tx } from './operations.ts';
import { currency, money } from './prices.ts';
import { code, coupon, order, discount } from './checkout.ts';
import { product } from './products.ts';

const action = operations('M31', 'coupons');
const key = z.strictObject({ couponId: name });
const description = z.string().trim().max(1000);
const maxUses = z.int().min(1).max(1_000_000_000).nullable();
const discountBps = z.int().min(1).max(10000).describe('Basis points, 1000 means ten percent');
const value = { discountBps: discountBps.optional(), amountMinor: money.optional(), currency: currency.optional() };
const productIds = z.array(name).max(100);
const row = z.object({ id: name, name, code, description, discountBps: discountBps.nullable(), amountMinor: money.nullable(), currency: currency.nullable(),
  validFrom: z.string().nullable(), validUntil: z.string().nullable(), active: z.boolean(), maxUses, uses: z.int(), productIds, updatedAt: z.string() });
function terms(input: { discountBps?: number; amountMinor?: number; currency?: string }) {
  check(input.discountBps ? !input.amountMinor && !input.currency : !!input.amountMinor && !!input.currency, 'Provide discountBps alone or amountMinor with currency');
  return { discountBps: input.discountBps ?? null, amountMinor: input.amountMinor ?? null, currency: input.currency ?? null };
}
async function edit(tx: Tx, couponId: string, changes: Partial<Pick<z.output<typeof row>, 'name' | 'description' | 'amountMinor' | 'currency' | 'discountBps' | 'maxUses' | 'productIds'>> & { validFrom?: Date | null; validUntil?: Date | null }) {
  const current = await coupon(tx, couponId, true);
  check(changes.maxUses == null || changes.maxUses >= current.uses, 'Limit cannot be below redemptions');
  return tx.salesCoupon.update({ where: { id: couponId, active: true }, data: changes });
}
export const couponsModule: BusinessModule = {
  id: 'M31', key: 'coupons', name: 'Coupons', description: 'Order promotions, validity dates, eligible products and redemption limits.',
  actions: [
    action(1, 'create', 'Create coupon', 'Create a unique code with either a percentage in basis points or fixed currency discount.',
      z.strictObject({ code, ...value, description: description.optional(), maxUses: maxUses.optional() }), row, async (tx, data) => {
        check(!await tx.salesCoupon.findUnique({ where: { code: data.code } }), 'Code already used');
        return tx.salesCoupon.create({ data: { ...data, name: data.code, ...terms(data), productIds: [] } });
      }),
    action(2, 'get', 'Get coupon details', 'Read limits, product restrictions and usage by ID.', key, row, (tx, data) => coupon(tx, data.couponId)),
    action(3, 'search', 'Search coupons', 'Look up a code or description and filter active promotions.',
      z.strictObject({ ...page, query: name.optional(), active: z.boolean().optional() }), z.object({ total: z.int(), items: z.array(row) }),
      async (tx, { limit, offset, active, query }) => {
        const where = { active, OR: query ? [{ code: { contains: query.toUpperCase() } }, { description: { contains: query } }] : undefined };
        return { total: await tx.salesCoupon.count({ where }), items: await tx.salesCoupon.findMany({ where, skip: offset, take: limit, orderBy: { code: 'asc' } }) };
      }),
    action(4, 'describe', 'Update coupon description', 'Change the internal explanation of an active discount.',
      key.extend({ description }), row, (tx, data) => edit(tx, data.couponId, { description: data.description })),
    action(5, 'set_discount', 'Set discount value', 'Replace the active discount with basis points or fixed minor units and currency.',
      key.extend(value), row, (tx, data) => edit(tx, data.couponId, terms(data))),
    action(6, 'set_window', 'Set coupon validity window', 'Replace both endpoints using offsets. Null clears that boundary. End is exclusive.',
      key.extend({ validFrom: date.nullable(), validUntil: date.nullable() }), row, (tx, data) => {
        const validFrom = data.validFrom ? new Date(data.validFrom) : null;
        const validUntil = data.validUntil ? new Date(data.validUntil) : null;
        check(!validFrom || !validUntil || validFrom < validUntil, 'End must be after start');
        return edit(tx, data.couponId, { validFrom, validUntil });
      }),
    action(7, 'set_limit', 'Set redemption limit', 'Cap total uses or set null for unlimited redemptions.',
      key.extend({ maxUses }), row, (tx, data) => edit(tx, data.couponId, { maxUses: data.maxUses })),
    action(8, 'restrict', 'Restrict coupon to products', 'Replace eligible product IDs. An empty array means all products.',
      key.extend({ productIds }), row, async (tx, data) => {
        const ids = [...new Set(data.productIds)];
        for (const id of ids) await product(tx, id);
        return edit(tx, data.couponId, { productIds: ids });
      }),
    action(9, 'validate', 'Validate coupon for order', 'Check eligibility and calculate discount for a draft order without applying it or consuming a redemption.',
      key.extend({ orderId: name }), z.object({ couponId: name, orderId: name, discountMinor: money, currency, valid: z.literal(true) }), async (tx, data) => {
        const draft = await order(tx, data.orderId, 'draft');
        const result = discount(draft, await coupon(tx, data.couponId));
        return { ...data, currency: draft.currency, valid: true, discountMinor: result.discountMinor };
      }),
    action(10, 'deactivate', 'Deactivate coupon', 'Stop new redemptions after approval. Submitted orders retain their discount.',
      key, row, async (tx, data) => {
        await coupon(tx, data.couponId, true);
        return tx.salesCoupon.update({ where: { id: data.couponId, active: true }, data: { active: false } });
      }, async (tx, input) => reviewRecord(await coupon(tx, input.couponId, true), 'Deactivate coupon', 'Stop accepting this code on future orders?',
        'Deactivate', 'Coupon deactivated.')),
  ],
};
