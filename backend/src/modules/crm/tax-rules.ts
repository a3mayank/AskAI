import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';
import { product } from './products.ts';
import { calculate, order, orderKey, region, totals } from './checkout.ts';
import { currency } from './prices.ts';

const action = operations('M34', 'tax_rules');
const key = z.strictObject({ ruleId: name });
const category = name.toUpperCase().nullable().describe('Uppercase category. Null means all products for a rule or no category for a product.');
const rateBps = z.int().min(0).max(10000).describe('Basis points. 1800 equals 18 percent.');
const settings = { name, rateBps, region, category: category.default(null), inclusive: z.boolean().default(false) };
const rule = z.object({ ...settings, id: name, active: z.boolean(), updatedAt: z.string() });
async function get(tx: Tx, ruleId: string, edit = false) {
  const row = requireRecord(await tx.salesTaxRule.findUnique({ where: { id: ruleId } }), 'Tax rule not found');
  check(!edit || row.active, 'Tax rule is inactive');
  return row;
}
async function edit(tx: Tx, ruleId: string, changes: Partial<Pick<z.output<typeof rule>, 'rateBps' | 'region' | 'inclusive' | 'active'>>) {
  await get(tx, ruleId, true);
  return tx.salesTaxRule.update({ where: { id: ruleId, active: true }, data: changes });
}
export const taxRulesModule: BusinessModule = {
  id: 'M34', key: 'tax_rules', name: 'Tax Rules', description: 'Synthetic sales tax policies, product categories and customer exemptions. Local calculations only.',
  actions: [
    action(1, 'create', 'Create tax rule', 'Create one local tax for an exact region with optional product category. Matching rates stack.',
      z.strictObject(settings), rule, async (tx, data) => {
        check(!await tx.salesTaxRule.findFirst({ where: { ...data, active: true } }), 'Identical active tax rule exists');
        return tx.salesTaxRule.create({ data });
      }),
    action(2, 'get', 'Get tax rule', 'Read region, basis points, category, mode and exemption count.', key, rule.extend({ exemptions: z.int() }),
      async (tx, data) => ({ ...await get(tx, data.ruleId), exemptions: await tx.taxExemption.count({ where: data }) })),
    action(3, 'list', 'List tax rules', 'Search tax rules by name, exact shipping region, category and active flag.',
      z.strictObject({ ...page, query: name.optional(), region: region.optional(), category: category.optional(), active: z.boolean().optional() }),
      z.object({ total: z.int(), items: z.array(rule) }), async (tx, { limit, offset, query, ...filter }) => {
        const where = { ...filter, name: { contains: query } };
        return { total: await tx.salesTaxRule.count({ where }), items: await tx.salesTaxRule.findMany({ where, skip: offset,
          take: limit, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) };
      }),
    action(4, 'set_rate', 'Set tax rate', 'Set a simulated percentage in basis points on an active rule.',
      key.extend({ rateBps }), rule, (tx, data) => edit(tx, data.ruleId, { rateBps: data.rateBps })),
    action(5, 'set_region', 'Set applicable region', 'Choose an exact region token that matches the shipping address.',
      key.extend({ region }), rule, (tx, data) => edit(tx, data.ruleId, { region: data.region })),
    action(6, 'set_category', 'Set product tax category', 'Classify an active product for category-specific tax rules. Null clears it.',
      z.strictObject({ productId: name, category }), z.object({ id: name, name, taxCategory: category }), async (tx, data) => {
        await product(tx, data.productId);
        return tx.catalogProduct.update({ where: { id: data.productId }, data: { taxCategory: data.category } });
      }),
    action(7, 'set_inclusive', 'Set tax-inclusive pricing', 'Choose if this rule is already included in the stated unit price.',
      key.extend({ inclusive: z.boolean() }), rule, (tx, data) => edit(tx, data.ruleId, { inclusive: data.inclusive })),
    action(8, 'exempt', 'Record customer tax exemption', 'After confirmation record a synthetic exemption on one rule and contact. Use exempt false to revoke it.',
      key.extend({ contactId: name, reason: name, exempt: z.boolean().default(true) }),
      key.extend({ contactId: name, exempt: z.boolean(), reason: name }), async (tx, data) => {
        const { contactId, ruleId, exempt, reason } = data;
        await get(tx, ruleId, true);
        await getContact(tx, contactId, true);
        const pair = { ruleId, contactId };
        if (exempt) await tx.taxExemption.upsert({ where: { ruleId_contactId: pair }, create: { ...pair, reason }, update: { reason } });
        else check((await tx.taxExemption.deleteMany({ where: pair })).count === 1, 'No exemption found');
        await tx.salesTaxRule.update({ where: { id: ruleId }, data: { updatedAt: new Date() } });
        return data;
      }, async (tx, data) => {
        const row = await get(tx, data.ruleId, true);
        await getContact(tx, data.contactId, true);
        const title = data.exempt ? 'Add exemption' : 'Revoke exemption';
        return reviewRecord(row, title, data.contactId + ' · ' + row.name + ' · ' + data.reason, title, 'Local tax treatment updated.', [data.contactId]);
      }),
    action(9, 'calculate', 'Calculate tax for order', 'Compute draft taxes after discount. Existing submitted orders return frozen amounts. Region and address required.',
      orderKey, totals.extend({ orderId: name, currency }), async (tx, data) => {
        const row = await order(tx, data.orderId);
        check(!!row.address, 'Set the order shipping region first');
        return { ...data, currency: row.currency, ...row.status === 'draft' ? await calculate(tx, row) : row };
      }),
    action(10, 'deactivate', 'Deactivate tax rule', 'Stop applying this simulated rate to future submissions after review.',
      key, rule, (tx, data) => edit(tx, data.ruleId, { active: false }), async (tx, data) => {
        const row = await get(tx, data.ruleId, true);
        return reviewRecord(row, 'Deactivate tax rule', row.region + ' · ' + row.rateBps + ' bps · ' + row.name,
          'Deactivate', 'Future orders will ignore this rule.');
      }),
  ],
};
