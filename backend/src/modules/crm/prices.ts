import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { product } from './products.ts';

const action = operations('M26', 'prices');
const id = z.strictObject({ priceId: name });
const codes = new Set(Intl.supportedValuesOf('currency'));
export const currency = z.string().trim().toUpperCase().length(3).refine(value => codes.has(value), 'Use a recognized ISO currency code');
export const money = z.int().min(1).max(2_000_000_000).describe('Positive integer in minor units, for example 1250 for USD 12.50');
const interval = z.enum(['once', 'day', 'week', 'month', 'year']);
const trialDays = z.int().min(0).max(365);
const details = z.object({ id: name, productId: name, name, amountMinor: money, currency, interval, trialDays, isDefault: z.boolean(),
  archivedAt: z.string().nullable(), updatedAt: z.string() });
export async function price(tx: Tx, priceId: string, active = true) {
  const row = requireRecord(await tx.catalogPrice.findUnique({ where: { id: priceId } }), 'Price not found');
  check(!active || !row.archivedAt, 'Choose an active price');
  return row;
}
async function change(tx: Tx, priceId: string, data: Partial<Pick<z.output<typeof details>, 'name' | 'amountMinor' | 'currency' | 'interval' | 'trialDays'>>) {
  const row = await price(tx, priceId);
  check((data.interval ?? row.interval) !== 'once' || !(data.trialDays ?? row.trialDays), 'Remove the trial before switching to a one-time price');
  return tx.catalogPrice.update({ where: { id: priceId, archivedAt: null }, data });
}
export const pricesModule: BusinessModule = {
  id: 'M26', key: 'prices', name: 'Prices', description: 'Configure one-time and recurring product prices, currency, default selection and trials.',
  actions: [
    action(1, 'create', 'Create product price', 'Set an amount in minor units and currency. The first active price becomes the product default.',
      z.strictObject({ productId: name, name, amountMinor: money, currency, interval: interval.default('once'), trialDays: trialDays.default(0) }), details,
      async (tx, input) => {
        await product(tx, input.productId);
        check(input.interval !== 'once' || !input.trialDays, 'Trials require a recurring price');
        const other = await tx.catalogPrice.findFirst({ where: { productId: input.productId, archivedAt: null } });
        return tx.catalogPrice.create({ data: { ...input, isDefault: !other } });
      }),
    action(2, 'get', 'Get price details', 'Look up a price by ID including archived terms.', id, details, (tx, data) => price(tx, data.priceId, false)),
    action(3, 'list', 'List product prices', 'List prices by product, currency, interval or label. Default prices first.',
      z.strictObject({ ...page, productId: name.optional(), query: name.optional(), currency: currency.optional(), interval: interval.optional(), includeArchived: z.boolean().default(false) }),
      z.object({ total: z.int(), items: z.array(details) }), async (tx, { query, offset, limit, includeArchived, ...filters }) => {
        const where = { ...filters, name: { contains: query }, archivedAt: includeArchived ? undefined : null };
        return { total: await tx.catalogPrice.count({ where }), items: await tx.catalogPrice.findMany({ where,
          orderBy: [{ isDefault: 'desc' }, { name: 'asc' }, { id: 'asc' }], skip: offset, take: limit }) };
      }),
    action(4, 'rename', 'Update price label', 'Rename a price without changing its amount.',
      id.extend({ name }), details, (tx, data) => change(tx, data.priceId, { name: data.name })),
    action(5, 'set_amount', 'Set price amount', 'Set the amount in minor units for future lines. Existing line snapshots stay fixed.',
      id.extend({ amountMinor: money }), details, (tx, data) => change(tx, data.priceId, { amountMinor: data.amountMinor })),
    action(6, 'set_currency', 'Set price currency', 'Relabel the existing minor units with a new currency. No exchange rate conversion.',
      id.extend({ currency }), details, (tx, data) => change(tx, data.priceId, { currency: data.currency })),
    action(7, 'set_interval', 'Set billing interval', 'Choose once, day, week, month or year. Does not start a subscription.',
      id.extend({ interval }), details, (tx, data) => change(tx, data.priceId, { interval: data.interval })),
    action(8, 'set_trial', 'Set trial period', 'Set trial days on a recurring price. Zero clears the trial.',
      id.extend({ trialDays }), details, (tx, data) => change(tx, data.priceId, { trialDays: data.trialDays })),
    action(9, 'set_default', 'Set default product price', 'Select the only default among the product’s active prices.', id, details,
      async (tx, input) => {
        const row = await price(tx, input.priceId);
        await tx.catalogPrice.updateMany({ where: { productId: row.productId, isDefault: true }, data: { isDefault: false } });
        return tx.catalogPrice.update({ where: { id: row.id }, data: { isDefault: true } });
      }),
    action(10, 'archive', 'Archive price', 'Retire an active price after approval. Select another default first if one exists.',
      id, details, async (tx, input) => {
        await retire(tx, input.priceId);
        return tx.catalogPrice.update({ where: { id: input.priceId }, data: { isDefault: false, archivedAt: new Date() } });
      }, async (tx, data) => {
        const row = await retire(tx, data.priceId);
        return reviewRecord(row, 'Archive price', 'Retire ' + row.name + ' (' + row.currency + ' ' + row.amountMinor + ' minor units)?',
          'Archive price', 'Price retired.', [row.productId]);
      }),
  ],
};
async function retire(tx: Tx, priceId: string) {
  const row = await price(tx, priceId);
  check(!row.isDefault || !await tx.catalogPrice.findFirst({ where: { productId: row.productId, id: { not: priceId }, archivedAt: null } }),
    'Choose another default before archiving this price');
  return row;
}
