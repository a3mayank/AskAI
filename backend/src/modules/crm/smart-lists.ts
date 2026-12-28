import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, page, check, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { recordType, type Reference } from './record-links.ts';
import { getField } from './custom-fields.ts';

const action = operations('M09', 'smart_lists');
const identifier = z.strictObject({ listId: name });
const mode = z.enum(['all', 'any']);
const scalar = z.union([z.string().max(5000), z.boolean(), z.number()]);
const rule = z.strictObject({
  field: name.describe('Built-in key such as name, status, email, score, amount, priority, tag, or custom:<fieldId>'),
  operator: z.enum(['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'empty', 'present']),
  value: scalar.optional(),
});
const rules = z.array(rule).min(1).max(25);
const list = z.object({ id: name, name, recordType, mode, rules, updatedAt: z.string() });
const match = z.object({ recordId: name, recordName: z.string(), values: z.record(z.string(), scalar.nullable()) });
const results = z.object({ labels: z.record(z.string(), name), records: z.array(match), total: z.int() });
type Rule = z.output<typeof rule>;
type Kind = Reference['recordType'];
type Value = z.output<typeof scalar> | null;
const builtins: Record<Kind, Record<string, string>> = {
  contact: { firstName: 'text', lastName: 'text', email: 'text', phone: 'text', emailAllowed: 'boolean' },
  company: { domain: 'text', industry: 'text', email: 'text', phone: 'text' },
  lead: { email: 'text', phone: 'text', score: 'number', source: 'text', status: 'text' },
  opportunity: { amount: 'number', status: 'text', stageId: 'text' },
  pipeline: {}, stage: { probability: 'number', pipelineId: 'text' },
  task: { priority: 'text', status: 'text', description: 'text' },
};
async function validate(tx: Tx, type: Kind, filters: Rule[]) {
  const labels: Record<string, string> = {};
  const fields = new Map(Object.entries({ ...builtins[type], name: 'text', tag: 'tag', id: 'text' }));
  for (const filter of filters) {
    const { field, operator, value } = filter;
    if (field.startsWith('custom:') && !fields.has(field)) {
      const row = await getField(tx, field.slice(7));
      check(row.recordType === type, 'Field belongs to a different module');
      fields.set(field, row.type);
      labels[field] = row.label;
    }
    const kind = fields.get(field);
    check(!!kind, 'Unsupported field. Choose ' + [...fields.keys()].join(', ') + ' or custom:<fieldId>');
    if (operator === 'empty' || operator === 'present') {
      check(value === undefined, 'Omit value for empty and present');
      continue;
    }
    check(typeof value === (kind === 'number' || kind === 'boolean' ? kind : 'string'), 'Incorrect value type for ' + field);
    if (kind === 'date') check(z.iso.date().safeParse(value).success, 'Use YYYY-MM-DD dates');
    if (operator === 'contains') check(kind === 'text', 'Contains requires text');
    if (!['eq', 'ne', 'contains'].includes(operator)) check(['number', 'date'].includes(kind), 'Ordering requires a number or date');
  }
  return labels;
}
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.smartList.findUnique({ where: { id } }), 'Smart list not found');
}
async function batch(tx: Tx, type: Kind, after?: string) {
  const args = { where: { id: { gt: after } }, orderBy: { id: 'asc' as const }, take: 250 };
  switch (type) {
    case 'contact': return tx.contact.findMany({ ...args, where: { ...args.where, archivedAt: null } });
    case 'company': return tx.company.findMany({ ...args, where: { ...args.where, archivedAt: null } });
    case 'pipeline': return tx.pipeline.findMany({ ...args, where: { ...args.where, archivedAt: null } });
    case 'stage': return tx.stage.findMany({ ...args, where: { ...args.where, pipeline: { archivedAt: null } } });
    case 'opportunity': return tx.opportunity.findMany(args);
    case 'task': return tx.task.findMany(args);
    case 'lead': return tx.lead.findMany(args);
  }
}
function matches(raw: Value | string[], rule: Rule): boolean {
  const { operator, value } = rule;
  const empty = raw === null || raw === '' || (Array.isArray(raw) && !raw.length);
  if (operator === 'empty') return empty;
  if (operator === 'present') return !empty;
  if (empty || raw === null || value === undefined) return false;
  const normalize = (v: Value) => typeof v === 'string' ? v.toLowerCase() : v;
  const values = Array.isArray(raw) ? raw : [raw];
  const equal = values.some(item => normalize(item) === normalize(value));
  switch (operator) {
    case 'eq': return equal;
    case 'ne': return !equal;
    case 'contains': return String(raw).toLowerCase().includes(String(value).toLowerCase());
    case 'gt': return raw > value;
    case 'gte': return raw >= value;
    case 'lt': return raw < value;
    case 'lte': return raw <= value;
  }
}
export async function evaluate(tx: Tx, listId: string, offset: number, limit: number) {
  const row = await get(tx, listId);
  const type = recordType.parse(row.recordType);
  const filters = rules.parse(row.rules);
  const labels = await validate(tx, type, filters);
  const keys = [...new Set(filters.map(r => r.field))];
  const custom = keys.filter(k => k.startsWith('custom:')).map(k => k.slice(7));
  const records: z.output<typeof match>[] = [];
  let total = 0;
  let after: string | undefined;
  while (true) {
    const rows = await batch(tx, type, after);
    if (!rows.length) break;
    const ids = rows.map(item => item.id);
    const extras = new Map<string, Map<string, Value>>();
    if (custom.length) {
      const data = await tx.fieldValue.findMany({ where: { recordId: { in: ids }, fieldId: { in: custom } } });
      for (const item of data) {
        const map = extras.get(item.recordId) ?? new Map<string, Value>();
        map.set('custom:' + item.fieldId, scalar.parse(item.value));
        extras.set(item.recordId, map);
      }
    }
    const tags = new Map<string, string[]>();
    if (keys.includes('tag')) {
      for (const item of await tx.tagLink.findMany({ where: { recordType: type, recordId: { in: ids } }, include: { tag: true }, orderBy: { tagId: 'asc' } })) {
        const labels = tags.get(item.recordId) ?? [];
        labels.push(item.tag.name);
        tags.set(item.recordId, labels);
      }
    }
    for (const item of rows) {
      const recordName = 'firstName' in item ? [item.firstName, item.lastName].filter(Boolean).join(' ') : 'title' in item ? item.title : item.name;
      const read = (key: string) => {
        if (key === 'name') return recordName;
        if (key === 'tag') return tags.get(item.id) ?? [];
        if (key.startsWith('custom:')) return extras.get(item.id)?.get(key) ?? null;
        if (key === 'amount' && 'amount' in item) return Number(item.amount);
        return scalar.nullable().parse(Reflect.get(item, key));
      };
      const test = (filter: Rule) => matches(read(filter.field), filter);
      if (!(row.mode === 'all' ? filters.every(test) : filters.some(test))) continue;
      if (total++ < offset || records.length >= limit) continue;
      const values: Record<string, Value> = {};
      for (const key of keys) {
        const val = read(key);
        values[key] = Array.isArray(val) ? val.join(', ') : val;
      }
      records.push({ recordId: item.id, recordName, values });
    }
    after = ids.at(-1);
    if (rows.length < 250) break;
  }
  return { records, total, keys, type, labels };
}
function csvCell(value: Value) {
  const text = String(value ?? '');
  const safe = typeof value === 'string' && /^[\s]*[=+@-]|^[\r\n\t]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
export const smartListsModule: BusinessModule = {
  id: 'M09', key: 'smart_lists', name: 'Smart Lists', description: 'Dynamic audiences using saved filters on CRM data, tags and custom fields.',
  actions: [
    action(1, 'create', 'Create smart list', 'Save dynamic filters with all or any matching. Use custom:<fieldId> for typed fields, tag for a tag name.',
      z.strictObject({ recordType, name, mode: mode.default('all'), rules }), list, async (tx, data) => {
        await validate(tx, data.recordType, data.rules);
        return tx.smartList.create({ data });
      }),
    action(2, 'get', 'Get smart list definition', 'Read saved filters and match mode by list ID.', identifier, list, (tx, data) => get(tx, data.listId)),
    action(3, 'list', 'List smart lists', 'Find saved audiences by name or singular module type.',
      z.strictObject({ ...page, query: name.optional(), recordType: recordType.optional() }), z.object({ lists: z.array(list), total: z.int() }),
      async (tx, { query, recordType, limit, offset }) => {
        const where = { name: { contains: query }, recordType };
        return { lists: await tx.smartList.findMany({ where, take: limit, skip: offset, orderBy: [{ name: 'asc' }, { id: 'asc' }] }), total: await tx.smartList.count({ where }) };
      }),
    action(4, 'rename', 'Rename smart list', 'Change an audience name without changing filters.', identifier.extend({ name }), list,
      async (tx, { listId, name }) => {
        await get(tx, listId);
        return tx.smartList.update({ where: { id: listId }, data: { name } });
      }),
    action(5, 'update_rules', 'Update filter rules', 'Replace all saved rules and optionally change all/any matching.',
      identifier.extend({ rules, mode: mode.optional() }), list, async (tx, { listId, rules, mode }) => {
        const row = await get(tx, listId);
        await validate(tx, recordType.parse(row.recordType), rules);
        return tx.smartList.update({ where: { id: listId }, data: { rules, mode } });
      }),
    action(6, 'preview', 'Preview matching records', 'Evaluate current records and return a page of matching names, IDs and filter values.',
      identifier.extend(page), results, (tx, data) => evaluate(tx, data.listId, data.offset, data.limit)),
    action(7, 'count', 'Count matching records', 'Count current matches for a saved audience.', identifier,
      z.object({ total: z.int() }), async (tx, data) => ({ total: (await evaluate(tx, data.listId, 0, 0)).total })),
    action(8, 'export', 'Export matching records', 'Export matching IDs, names and filter values as CSV. Page with offset and limit up to 100 rows.',
      identifier.extend(page), z.object({ csv: z.string(), total: z.int(), nextOffset: z.int().nullable() }),
      async (tx, { listId, offset, limit }) => {
        const { records, total, keys, type, labels } = await evaluate(tx, listId, offset, limit);
        const columns = keys.filter(key => !['id', 'name'].includes(key));
        const lines = [['recordType', 'recordId', 'recordName', ...columns.map(key => labels[key] ?? key)],
          ...records.map(row => [type, row.recordId, row.recordName, ...columns.map(k => row.values[k] ?? null)])];
        return { csv: lines.map(line => line.map(csvCell).join(',')).join('\r\n') + '\r\n', total, nextOffset: offset + records.length < total ? offset + records.length : null };
      }),
    action(9, 'duplicate', 'Duplicate smart list', 'Copy filters into a separate list with a new name.',
      identifier.extend({ name }), list, async (tx, { listId, name }) => {
        const row = await get(tx, listId);
        return tx.smartList.create({ data: { recordType: row.recordType, rules: rules.parse(row.rules), mode: row.mode, name } });
      }),
    action(10, 'delete', 'Delete smart list', 'Remove a saved definition after confirmation. Matching records are retained.',
      identifier, identifier, async (tx, { listId }) => {
        await get(tx, listId);
        await tx.smartList.delete({ where: { id: listId } });
        return { listId };
      }, async (tx, { listId }) => reviewRecord(await get(tx, listId), 'Delete smart list', 'Delete these filters and preserve every CRM record.',
        'Delete list', 'Smart list deleted.')),
  ],
};
