import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { currency } from './prices.ts';
import { address, calculate, code, makeLine, order, orderDetail, orderKey, orderStatus, quantity, totals, reviewOrder, save, stock } from './checkout.ts';
import { getContact } from './contacts/contact.service.ts';

const action = operations('M32', 'orders');
async function review(tx: Tx, orderId: string, submitting: boolean) {
  const row = await reviewOrder(tx, orderId, submitting);
  const title = submitting ? 'Submit order' : 'Cancel order';
  const info = [row.name, row.contactId, row.currency + ' ' + row.totalMinor + ' minor units',
    row.lines.map(line => line.quantity + ' × ' + line.name).join(', '), JSON.stringify(row.address), JSON.stringify(row.breakdown)].join(' · ');
  return reviewRecord(row, title, info, title, submitting ? 'Deduct inventory and freeze this order. No external charge.' :
    'Close this order and return any committed stock.', [row.contactId, ...row.lines.map(line => line.priceId)]);
}
export const ordersModule: BusinessModule = {
  id: 'M32', key: 'orders', name: 'Orders', description: 'Local draft baskets, product inventory, shipping details, discounts, tax and fulfillment.',
  actions: [
    action(1, 'create', 'Create draft order', 'Start an empty order for one CRM contact and currency.',
      z.strictObject({ name, currency, contactId: name }), orderDetail, async (tx, data) => {
        await getContact(tx, data.contactId, true);
        return tx.salesOrder.create({ data: { ...data, lines: [], breakdown: [] } });
      }),
    action(2, 'get', 'Get order details', 'Read items, address, coupon, amounts and status. Draft totals are recalculated against current rules.',
      orderKey, orderDetail, async (tx, data) => {
        const row = await order(tx, data.orderId);
        return row.status === 'draft' ? { ...row, ...await calculate(tx, row) } : row;
      }),
    action(3, 'search', 'Search orders', 'List saved order snapshots by name, ID, status, contact or coupon. Use get to recalculate a draft.',
      z.strictObject({ ...page, query: name.optional(), contactId: name.optional(), couponId: name.optional(), status: orderStatus.optional() }),
      z.object({ total: z.int(), items: z.array(orderDetail) }), async (tx, { limit, offset, query, ...filters }) => {
        const where = { ...filters, OR: query ? [{ name: { contains: query } }, { id: query }] : undefined };
        return { total: await tx.salesOrder.count({ where }), items: await tx.salesOrder.findMany({ where, skip: offset, take: limit,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }) };
      }),
    action(4, 'add_line', 'Add order line item', 'Snapshot a one-time price of an active product or variant. Stock is committed on submit.',
      orderKey.extend({ productId: name, priceId: name.optional(), variantId: name.optional(), quantity }), orderDetail, async (tx, input) => {
        const row = await order(tx, input.orderId, 'draft');
        check(row.lines.length < 60, 'Maximum 60 lines');
        row.lines.push(await makeLine(tx, row, input));
        return save(tx, row);
      }),
    action(5, 'set_quantity', 'Update order quantity', 'Change draft line quantity by lineId. Zero removes a line. Clear a coupon first if it would no longer qualify.',
      orderKey.extend({ lineId: name, quantity: quantity.min(0) }), orderDetail, async (tx, input) => {
        const row = await order(tx, input.orderId, 'draft');
        const item = requireRecord(row.lines.find(part => part.id === input.lineId) ?? null, 'Order line not found');
        if (!input.quantity) row.lines = row.lines.filter(part => part !== item);
        else {
          item.quantity = input.quantity;
          item.subtotalMinor = item.amountMinor * input.quantity;
        }
        return save(tx, row);
      }),
    action(6, 'set_address', 'Set order shipping address', 'Replace draft address. Use the tax rule region and two-letter country code.',
      orderKey.extend({ address }), orderDetail, async (tx, data) => save(tx, { ...await order(tx, data.orderId, 'draft'), address: data.address })),
    action(7, 'apply_coupon', 'Apply coupon to order', 'Set a valid code on a draft order. Use null to clear the current coupon. Redemptions count at submission.',
      orderKey.extend({ code: code.nullable() }), orderDetail, async (tx, data) => {
        const row = await order(tx, data.orderId, 'draft');
        row.couponId = data.code ? requireRecord(await tx.salesCoupon.findUnique({ where: { code: data.code } }), 'Coupon not found').id : null;
        return save(tx, row);
      }),
    action(8, 'submit', 'Submit order', 'Review and freeze the current draft total. Deduct stock and redeem the coupon exactly once. No payment is taken.',
      orderKey, orderDetail, async (tx, data) => {
        const row = await reviewOrder(tx, data.orderId, true);
        await stock(tx, row, 'take');
        if (row.couponId) await tx.salesCoupon.update({ where: { id: row.couponId, active: true }, data: { uses: { increment: 1 } } });
        const { subtotalMinor, discountMinor, taxMinor, includedMinor, totalMinor, breakdown } = totals.parse(row);
        return tx.salesOrder.update({ where: { id: row.id, status: 'draft' }, data: { subtotalMinor, discountMinor, taxMinor, includedMinor,
          totalMinor, breakdown, status: 'submitted', submittedAt: new Date() } });
      }, (tx, data) => review(tx, data.orderId, true)),
    action(9, 'cancel', 'Cancel order', 'Cancel a draft or submitted purchase after confirmation. Restore consumed stock and coupon use once.',
      orderKey, orderDetail, async (tx, data) => {
        const row = await reviewOrder(tx, data.orderId, false);
        if (row.status === 'submitted') {
          await stock(tx, row, 'return');
          if (row.couponId) await tx.salesCoupon.update({ where: { id: row.couponId, uses: { gt: 0 } }, data: { uses: { decrement: 1 } } });
        }
        return tx.salesOrder.update({ where: { id: row.id, status: row.status }, data: { status: 'cancelled', cancelledAt: new Date() } });
      }, (tx, data) => review(tx, data.orderId, false)),
    action(10, 'fulfill', 'Mark order fulfilled', 'Mark a submitted purchase fulfilled after confirmation. There is no shipping integration.',
      orderKey, orderDetail, async (tx, data) => {
        const row = await order(tx, data.orderId, 'submitted');
        return tx.salesOrder.update({ where: { id: row.id, status: 'submitted' }, data: { status: 'fulfilled', fulfilledAt: new Date() } });
      }, async (tx, data) => {
        const row = await order(tx, data.orderId, 'submitted');
        return reviewRecord(row, 'Mark order fulfilled', row.name + ' · ' + row.contactId + ' · ' + row.currency + ' ' + row.totalMinor +
          ' minor units. Record local fulfillment?', 'Mark fulfilled', 'Order finalized.', [row.contactId]);
      }),
  ],
};
