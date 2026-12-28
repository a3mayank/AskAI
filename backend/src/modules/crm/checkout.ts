import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { check, name, requireRecord, type Tx } from './operations.ts';
import { currency, money, price } from './prices.ts';
import { product } from './products.ts';
import { getContact } from './contacts/contact.service.ts';

export const quantity = z.int().min(1).max(1_000_000);
export const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{0,59}$/);
export const region = name.toUpperCase();
export const address = z.strictObject({ line1: name, line2: name.optional(), city: name, region, postalCode: name,
  country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/) });
export const orderKey = z.strictObject({ orderId: name });
const line = z.object({ id: name, productId: name, variantId: name.nullable(), priceId: name, name: z.string(), quantity,
  amountMinor: money, sku: name.nullable(), subtotalMinor: money });
export const lines = z.array(line).max(60);
export const totals = z.object({ subtotalMinor: z.int(), discountMinor: z.int(), includedMinor: z.int(), taxMinor: z.int(),
  totalMinor: z.int(), breakdown: z.array(z.object({ ruleId: name, name, taxMinor: z.int(), inclusive: z.boolean(), rateBps: z.int() })) });
export const orderStatus = z.enum(['draft', 'submitted', 'cancelled', 'fulfilled']);
export const orderDetail = totals.extend({ id: name, name, contactId: name, currency, status: orderStatus, address: address.nullable(),
  lines, couponId: name.nullable(), submittedAt: z.string().nullable(), cancelledAt: z.string().nullable(), fulfilledAt: z.string().nullable(), updatedAt: z.string() });
export async function order(tx: Tx, id: string, state?: string) {
  const row = requireRecord(await tx.salesOrder.findUnique({ where: { id } }), 'Order not found');
  check(!state || row.status === state, 'Expected ' + state + ' order');
  return { ...row, lines: lines.parse(row.lines), address: address.nullable().parse(row.address) };
}
export type Order = Awaited<ReturnType<typeof order>>;
export async function makeLine(tx: Tx, row: Order, data: { productId: string; variantId?: string; priceId?: string; quantity: number }) {
  const entry = await product(tx, data.productId);
  const variant = data.variantId ? requireRecord(entry.variants.find(item => item.id === data.variantId && item.active) ?? null, 'Choose an active variant of this product') : null;
  const selected = data.priceId ? await price(tx, data.priceId) : requireRecord(await tx.catalogPrice.findFirst({
    where: { productId: entry.id, archivedAt: null, isDefault: true } }), 'Set a default or select a price');
  check(selected.productId === entry.id && selected.currency === row.currency && selected.interval === 'once', 'Choose a matching one-time price in the order currency');
  return line.parse({ id: randomUUID(), name: variant ? entry.name + ' / ' + variant.name : entry.name,
    productId: entry.id, variantId: variant?.id ?? null, priceId: selected.id, amountMinor: selected.amountMinor,
    currency: row.currency, quantity: data.quantity, sku: (variant ?? entry).sku, subtotalMinor: selected.amountMinor * data.quantity });
}
export async function stock(tx: Tx, row: Order, mode: 'check' | 'take' | 'return') {
  const groups = new Map<string, { productId: string; variantId: string | null; units: number }>();
  for (const part of row.lines) {
    const id = part.variantId ?? part.productId;
    const prior = groups.get(id);
    groups.set(id, { productId: part.productId, variantId: part.variantId, units: part.quantity + (prior?.units ?? 0) });
  }
  for (const { productId, variantId, units } of groups.values()) {
    const root = await product(tx, productId, mode !== 'return');
    const target = variantId ? requireRecord(root.variants.find(item => item.id === variantId) ?? null, 'Variant missing') : root;
    const releasing = mode === 'return';
    check(releasing || (!('active' in target) || target.active) && target.quantity >= units, 'Stock unavailable for ' + target.name);
    check(!releasing || target.quantity + units <= 1_000_000_000, 'Restoring this quantity exceeds inventory limit');
    if (mode === 'check') continue;
    const data = { quantity: { increment: releasing ? units : -units } };
    const where = { id: target.id, quantity: target.quantity };
    if (variantId) await tx.productVariant.update({ where, data });
    else await tx.catalogProduct.update({ where, data });
  }
}
type Coupon = Awaited<ReturnType<typeof coupon>>;
export async function coupon(tx: Tx, couponId: string, active = false) {
  const row = requireRecord(await tx.salesCoupon.findUnique({ where: { id: couponId } }), 'Coupon not found');
  check(!active || row.active, 'Coupon deactivated');
  return { ...row, productIds: z.array(name).parse(row.productIds) };
}
function portion(value: number, weight: number, base: number) {
  return Number((BigInt(value) * BigInt(weight) + BigInt(Math.floor(base / 2))) / BigInt(base));
}
export function discount(row: Order, deal: Coupon) {
  const now = new Date();
  check(deal.active && (!deal.validFrom || deal.validFrom <= now) && (!deal.validUntil || now < deal.validUntil), 'Coupon is inactive or outside its validity window');
  check(deal.maxUses === null || deal.uses < deal.maxUses, 'Coupon redemption limit reached');
  check(!deal.currency || deal.currency === row.currency, 'Coupon currency does not match order');
  const eligible = row.lines.filter(item => !deal.productIds.length || deal.productIds.includes(item.productId));
  const base = eligible.reduce((sum, item) => sum + item.subtotalMinor, 0);
  check(base > 0, 'Add eligible products before using this coupon');
  const discountMinor = deal.discountBps ? portion(base, deal.discountBps, 10000) : Math.min(base, deal.amountMinor ?? 0);
  check(discountMinor > 0, 'No applicable discount');
  let running = 0;
  let shared = 0;
  const shares = new Map<string, number>();
  for (const item of eligible) {
    running += item.subtotalMinor;
    const rounded = portion(discountMinor, running, base);
    shares.set(item.id, rounded - shared);
    shared = rounded;
  }
  return { discountMinor, shares };
}
export async function calculate(tx: Tx, row: Order) {
  const subtotalMinor = row.lines.reduce((sum, item) => sum + item.subtotalMinor, 0);
  check(subtotalMinor <= 2_000_000_000, 'Order subtotal exceeds two billion minor units');
  const { discountMinor, shares } = row.couponId ? discount(row, await coupon(tx, row.couponId)) : { discountMinor: 0, shares: new Map<string, number>() };
  const exempt = await tx.taxExemption.findMany({ where: { contactId: row.contactId } });
  const rules = row.address ? await tx.salesTaxRule.findMany({ where: { active: true, region: row.address.region,
    id: { notIn: exempt.map(item => item.ruleId) } }, orderBy: { id: 'asc' } }) : [];
  const products = await tx.catalogProduct.findMany({ where: { id: { in: row.lines.map(item => item.productId) } } });
  const categories = new Map(products.map(p => [p.id, p.taxCategory]));
  const charges = new Map<string, number>();
  for (const part of row.lines) {
    const net = part.subtotalMinor - (shares.get(part.id) ?? 0);
    const applicable = rules.filter(rule => !rule.category || rule.category === categories.get(part.productId));
    const includedRate = applicable.reduce((sum, rule) => sum + (rule.inclusive ? rule.rateBps : 0), 0);
    let cumulative = 0;
    for (const rule of applicable) {
      const before = rule.inclusive ? cumulative : 0;
      if (rule.inclusive) cumulative += rule.rateBps;
      const tax = portion(net, before + rule.rateBps, 10000 + includedRate) - portion(net, before, 10000 + includedRate);
      charges.set(rule.id, (charges.get(rule.id) ?? 0) + tax);
    }
  }
  const breakdown = rules.filter(rule => charges.has(rule.id)).map(rule => ({
    ruleId: rule.id, name: rule.name, rateBps: rule.rateBps, inclusive: rule.inclusive, taxMinor: charges.get(rule.id)!,
  }));
  const includedMinor = breakdown.reduce((sum, item) => sum + (item.inclusive ? item.taxMinor : 0), 0);
  const taxMinor = breakdown.reduce((sum, item) => sum + item.taxMinor, 0);
  const totalMinor = subtotalMinor - discountMinor + taxMinor - includedMinor;
  check(totalMinor <= 2_000_000_000 && taxMinor <= 2_000_000_000, 'Order exceeds the supported total');
  return { subtotalMinor, discountMinor, taxMinor, includedMinor, totalMinor, breakdown };
}
export async function save(tx: Tx, row: Order) {
  const sums = await calculate(tx, row);
  return tx.salesOrder.update({ where: { id: row.id, status: 'draft' }, data: {
    ...sums, lines: row.lines, couponId: row.couponId, address: row.address ?? undefined,
  } });
}
export async function reviewOrder(tx: Tx, id: string, submitting: boolean) {
  const row = await order(tx, id);
  if (submitting) {
    check(row.status === 'draft' && !!row.address && !!row.lines.length, 'Draft requires a shipping address and at least one line');
    await getContact(tx, row.contactId, true);
    await stock(tx, row, 'check');
    return { ...row, ...await calculate(tx, row) };
  }
  check(row.status === 'submitted' || row.status === 'draft', 'Order is already final');
  return row;
}
