import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M25', 'products');
const id = z.strictObject({ productId: name });
const variantKey = id.extend({ variantId: name.optional() });
const quantity = z.int().min(0).max(1_000_000_000);
const sku = z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9._-]{0,79}$/);
const description = z.string().trim().max(3000);
const variant = z.object({ id: name, productId: name, name, sku: sku.nullable(), quantity, active: z.boolean(), updatedAt: z.string() });
const details = z.object({ id: name, name, description, taxCategory: name.nullable(), sku: sku.nullable(), quantity, archivedAt: z.string().nullable(),
  updatedAt: z.string(), variants: z.array(variant) });
const include = { variants: { orderBy: { name: 'asc' as const } } };
export async function product(tx: Tx, productId: string, active = true) {
  const row = requireRecord(await tx.catalogProduct.findUnique({ where: { id: productId }, include }), 'Product not found');
  check(!active || !row.archivedAt, 'Product is archived');
  return row;
}
async function availableSku(tx: Tx, value: string | null | undefined, exempt?: string) {
  if (!value) return;
  const root = await tx.catalogProduct.findUnique({ where: { sku: value } });
  const child = await tx.productVariant.findUnique({ where: { sku: value } });
  check((!root || root.id === exempt) && (!child || child.id === exempt), 'SKU already assigned');
}
async function changeStock(tx: Tx, data: { productId: string; variantId?: string }, changes: { sku?: string | null; quantity?: number }) {
  const row = await product(tx, data.productId);
  const child = data.variantId ? requireRecord(row.variants.find(v => v.id === data.variantId) ?? null, 'Choose a variant of this product') : null;
  await availableSku(tx, changes.sku, child?.id ?? row.id);
  if (child) await tx.productVariant.update({ where: { id: child.id }, data: changes });
  return tx.catalogProduct.update({ where: { id: row.id }, data: child ? { updatedAt: new Date() } : changes, include });
}
export const productsModule: BusinessModule = {
  id: 'M25', key: 'products', name: 'Products', description: 'CRM product catalog, SKU codes, variants and inventory levels.',
  actions: [
    action(1, 'create', 'Create product', 'Create a catalog product with optional SKU and opening stock. Set prices separately.',
      z.strictObject({ name, description: description.optional(), sku: sku.optional(), quantity: quantity.optional() }), details,
      async (tx, input) => {
        await availableSku(tx, input.sku);
        return tx.catalogProduct.create({ data: input, include });
      }),
    action(2, 'get', 'Get product details', 'Read a product with all variants and SKU quantities.', id, details, (tx, data) => product(tx, data.productId, false)),
    action(3, 'search', 'Search products', 'Filter catalog by product or variant name, SKU and archive state.',
      z.strictObject({ ...page, query: name.optional(), includeArchived: z.boolean().default(false) }),
      z.object({ total: z.int(), items: z.array(details) }), async (tx, { query, includeArchived, limit, offset }) => {
        const term = { contains: query };
        const where = { archivedAt: includeArchived ? undefined : null, OR: query ? [
          { name: term }, { sku: term }, { variants: { some: { OR: [{ name: term }, { sku: term }] } } },
        ] : undefined };
        return { total: await tx.catalogProduct.count({ where }), items: await tx.catalogProduct.findMany({
          where, include, skip: offset, take: limit, orderBy: [{ name: 'asc' }, { id: 'asc' }] }) };
      }),
    action(4, 'update', 'Update product details', 'Edit the name or description of an active product.',
      id.extend({ name: name.optional(), description: description.optional() }), details, async (tx, { productId, ...changes }) => {
        check(Object.keys(changes).length > 0, 'Provide product changes');
        await product(tx, productId);
        return tx.catalogProduct.update({ where: { id: productId }, data: changes, include });
      }),
    action(5, 'archive', 'Archive product', 'Retire the product and its prices after confirmation. Existing document snapshots are preserved.',
      id, details, async (tx, data) => {
        await product(tx, data.productId);
        const archivedAt = new Date();
        await tx.catalogPrice.updateMany({ where: { productId: data.productId, archivedAt: null }, data: { archivedAt, isDefault: false } });
        return tx.catalogProduct.update({ where: { id: data.productId }, data: { archivedAt }, include });
      }, async (tx, data) => {
        const row = await product(tx, data.productId);
        const prices = await tx.catalogPrice.findMany({ where: { productId: row.id, archivedAt: null }, orderBy: { id: 'asc' } });
        return reviewRecord(row, 'Archive product', 'Archive ' + row.name + ' and ' + prices.length + ' active prices?',
          'Archive product', 'Product retired.', prices.map(item => item.id));
      }),
    action(6, 'add_variant', 'Add product variant', 'Add a distinct variant with its own SKU and stock quantity.',
      id.extend({ name, sku: sku.optional(), quantity: quantity.optional() }), variant, async (tx, input) => {
        const row = await product(tx, input.productId);
        check(!row.variants.some(v => v.name.toLowerCase() === input.name.toLowerCase()), 'Variant already exists');
        await availableSku(tx, input.sku);
        return tx.productVariant.create({ data: input });
      }),
    action(7, 'update_variant', 'Update product variant', 'Rename, activate or deactivate a variant on the selected product.',
      id.extend({ variantId: name, name: name.optional(), active: z.boolean().optional() }), variant, async (tx, { productId, variantId, ...data }) => {
        const row = await product(tx, productId);
        check(Object.keys(data).length > 0 && row.variants.some(v => v.id === variantId), 'Select a variant and supply changes');
        check(!row.variants.some(v => v.id !== variantId && v.name.toLowerCase() === data.name?.toLowerCase()), 'Duplicate variant name');
        return tx.productVariant.update({ where: { id: variantId, productId }, data });
      }),
    action(8, 'set_sku', 'Set product SKU', 'Set a unique stock code for the base product or a variant. Null clears it.',
      variantKey.extend({ sku: sku.nullable() }), details, (tx, data) => changeStock(tx, data, { sku: data.sku })),
    action(9, 'set_inventory', 'Set inventory quantity', 'Replace absolute on-hand quantity for a product or variant. Zero means out of stock.',
      variantKey.extend({ quantity }), details, (tx, data) => changeStock(tx, data, { quantity: data.quantity })),
    action(10, 'availability', 'Get inventory availability', 'Check if a requested quantity of a particular SKU is available without reserving it.',
      variantKey.extend({ requested: quantity.min(1).default(1) }), z.object({ productId: name, variantId: name.nullable(), quantity, available: z.boolean() }),
      async (tx, input) => {
        const row = await product(tx, input.productId, false);
        const item = input.variantId ? requireRecord(row.variants.find(v => v.id === input.variantId) ?? null, 'Variant not found') : row;
        return { productId: row.id, variantId: input.variantId ?? null, quantity: item.quantity,
          available: !row.archivedAt && (!('active' in item) || item.active) && item.quantity >= input.requested };
      }),
  ],
};
