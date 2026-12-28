import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';
import { answers, emitEvent } from './triggers.ts';

const action = operations('M18', 'forms');
const id = z.strictObject({ formId: name });
const fieldKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).refine(k => !Object.hasOwn(Object.prototype, k), 'Choose another key');
const type = z.enum(['text', 'email', 'phone', 'number', 'date', 'checkbox', 'select']);
const rules = z.strictObject({
  required: z.boolean().default(false), min: z.number().optional(), max: z.number().optional(),
  minLength: z.int().min(0).max(5000).optional(), maxLength: z.int().positive().max(5000).optional(),
});
const field = z.strictObject({ key: fieldKey, label: name, type, options: z.array(name).max(50).default([]), rules: rules.default({ required: false }) });
const fields = z.array(field).max(40);
const definition = z.object({ id: name, name, fields, revision: z.int(), publishedRevision: z.int().nullable(),
  published: fields.nullable(), updatedAt: z.string(), _count: z.object({ submissions: z.int() }) });
const submission = z.object({ id: name, formId: name, revision: z.int(), contactId: name, requestId: name,
  answers, fields, createdAt: z.string() });
const include = { _count: { select: { submissions: true } } };
type Field = z.output<typeof field>;
async function get(tx: Tx, formId: string) {
  const row = requireRecord(await tx.crmForm.findUnique({ where: { id: formId }, include }), 'Form not found');
  return { ...row, fields: fields.parse(row.fields), published: fields.nullable().parse(row.published) };
}
function validate(items: Field[]) {
  check(items.length <= 40, 'Limit the form to 40 fields');
  const seen = new Set<string>();
  for (const item of items) {
    check(!seen.has(item.key), 'Duplicate key: ' + item.key);
    seen.add(item.key);
    const { min, max, minLength, maxLength } = item.rules;
    check(item.type === 'number' || (min === undefined && max === undefined), 'Use numeric bounds only on numbers');
    check(['text', 'phone', 'email'].includes(item.type) || (minLength === undefined && maxLength === undefined), 'Length limits require a text, phone or email field');
    check(min === undefined || max === undefined || min <= max, 'Minimum exceeds maximum');
    check(minLength === undefined || maxLength === undefined || minLength <= maxLength, 'Minimum length exceeds maximum length');
    check(item.type === 'select' ? item.options.length > 0 : !item.options.length, 'Only select fields require options');
    check(new Set(item.options.map(v => v.toLowerCase())).size === item.options.length, 'Use different option labels');
  }
}
function validateResponse(items: Field[], data: z.output<typeof answers>) {
  const allowed = new Set(items.map(item => item.key));
  for (const key of Object.keys(data)) check(allowed.has(key), 'Unrecognized field: ' + key);
  const normalized: z.output<typeof answers> = {};
  for (const { key, type, options, rules } of items) {
    const raw = data[key];
    const value = typeof raw === 'string' ? raw.trim() : raw;
    if (value === undefined || value === '') {
      check(!rules.required, 'Missing required field: ' + key);
      continue;
    }
    const invalid = 'Invalid ' + type + ' answer for ' + key;
    if (type === 'number') {
      check(typeof value === 'number' && value >= (rules.min ?? -Infinity) && value <= (rules.max ?? Infinity), invalid);
    } else if (type === 'checkbox') {
      check(typeof value === 'boolean' && (!rules.required || value), 'Expected a checkbox' + (rules.required ? ' checked' : '') + ' for ' + key);
    } else {
      check(typeof value === 'string', invalid);
      check(value.length >= (rules.minLength ?? 0) && value.length <= (rules.maxLength ?? 5000), invalid);
      if (type === 'email') check(z.email().safeParse(value).success, invalid);
      if (type === 'date') check(z.iso.date().safeParse(value).success, invalid);
      if (type === 'phone') check(/^\+?[0-9 ()-]+$/.test(value) && /^[0-9]{7,15}$/.test(value.replace(/\D/g, '')), invalid);
      if (type === 'select') check(options.includes(value), 'Choose a listed option for ' + key);
    }
    normalized[key] = value;
  }
  return normalized;
}
async function edit(tx: Tx, formId: string, change: (draft: Field[]) => Field[]) {
  const row = await get(tx, formId);
  const next = change(row.fields);
  validate(next);
  return tx.crmForm.update({ where: { id: formId, revision: row.revision }, data: { fields: next, revision: { increment: 1 } }, include });
}
function locate(items: Field[], key: string) {
  return requireRecord(items.find(item => item.key === key) ?? null, 'Field not found: ' + key);
}
const target = id.extend({ key: fieldKey });
export const formsModule: BusinessModule = {
  id: 'M18', key: 'forms', name: 'Forms', description: 'Versioned local CRM forms with validated simulated responses and trigger integration.',
  actions: [
    action(1, 'create', 'Create form', 'Create a draft with optional ordered fields. Use short unique keys like budget. Publishing is separate.',
      z.strictObject({ name, fields: fields.default([]) }), definition, async (tx, data) => {
        validate(data.fields);
        return tx.crmForm.create({ data, include });
      }),
    action(2, 'get', 'Get form definition', 'Read current draft and last published fields with revision numbers.', id, definition, (tx, input) => get(tx, input.formId)),
    action(3, 'list', 'List forms', 'Find form definitions and submission counts by name or publication state.',
      z.strictObject({ ...page, query: name.optional(), published: z.boolean().optional() }),
      z.object({ items: z.array(definition), total: z.int() }), async (tx, { query, limit, offset, published }) => {
        const where = { name: { contains: query }, publishedRevision: published === undefined ? undefined : published ? { not: null } : null };
        return { total: await tx.crmForm.count({ where }), items: await tx.crmForm.findMany({ where, include, take: limit, skip: offset,
          orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }) };
      }),
    action(4, 'add_field', 'Add form field', 'Append a field to the draft. Use a stable key and specify select options when applicable.',
      id.extend({ field }), definition, (tx, { formId, field }) => edit(tx, formId, items => [...items, field])),
    action(5, 'update_field', 'Update form field', 'Change a label, type or choices by stable key. Replace incompatible options or rules along with a type change.',
      target.extend({ label: name.optional(), type: type.optional(), options: field.shape.options.unwrap().optional(), rules: rules.optional() }),
      definition, (tx, { formId, key, ...changes }) => edit(tx, formId, items => {
        check(Object.keys(changes).length > 0, 'Specify a change');
        Object.assign(locate(items, key), changes);
        return items;
      })),
    action(6, 'reorder', 'Reorder form fields', 'List every draft key once in the desired order.',
      id.extend({ keys: z.array(fieldKey).max(40) }), definition, (tx, { formId, keys }) => edit(tx, formId, items => {
        check(items.length === keys.length && keys.length === new Set(keys).size, 'Supply each key exactly once');
        return keys.map(key => locate(items, key));
      })),
    action(7, 'set_rules', 'Set form validation rules', 'Replace one field’s requirements, numeric min/max or minLength/maxLength constraints.',
      target.extend({ rules }), definition, (tx, { formId, key, rules }) => edit(tx, formId, items => {
        locate(items, key).rules = rules;
        return items;
      })),
    action(8, 'publish', 'Publish form', 'Make this revision available for local simulated submissions. Further draft edits remain private until publication.',
      id.extend({ expectedRevision: z.int().positive().optional() }), definition, async (tx, { formId, expectedRevision }) => {
        const row = await get(tx, formId);
        check(row.fields.length > 0, 'Add fields first');
        check(!expectedRevision || row.revision === expectedRevision, 'Form changed. Review the latest revision.');
        validate(row.fields);
        return tx.crmForm.update({ where: { id: formId, revision: row.revision }, data: { published: row.fields, publishedRevision: row.revision }, include });
      }),
    action(9, 'submit', 'Submit simulated form response', 'Save a response for a known contact using the published keys. Supply a stable requestId for retries. Matching enabled triggers can queue approved work.',
      id.extend({ contactId: name, answers, requestId: name.optional(), expectedRevision: z.int().positive().optional() }),
      submission, async (tx, input) => {
        const { formId, contactId } = input;
        const requestId = input.requestId ?? randomUUID();
        const existing = await tx.formSubmission.findUnique({ where: { formId_requestId: { formId, requestId } } });
        if (existing) {
          const saved = fields.parse(existing.fields);
          if (input.expectedRevision) check(existing.revision === input.expectedRevision, 'Request ID belongs to another version');
          const resubmitted = validateResponse(saved, input.answers);
          check(existing.contactId === contactId && JSON.stringify(existing.answers) === JSON.stringify(resubmitted), 'Request ID already used for different input');
          return existing;
        }
        const row = await get(tx, formId);
        check(!!row.published && !!row.publishedRevision, 'Publish the form before submitting');
        check(!input.expectedRevision || input.expectedRevision === row.publishedRevision, 'Form changed. Reopen the published version.');
        await getContact(tx, contactId, true);
        const values = validateResponse(row.published, input.answers);
        const response = await tx.formSubmission.create({ data: { formId, contactId, revision: row.publishedRevision,
          fields: row.published, answers: values, requestId } });
        const event = Object.fromEntries(Object.entries(values).map(([k, v]) => ['answer.' + k, v]));
        await emitEvent(tx, 'form.submitted', response.id, contactId, { formId, ...event });
        return response;
      }),
    action(10, 'submissions', 'List form submissions', 'Read saved simulated answers and original field definitions by form, contact or published revision.',
      id.extend({ ...page, contactId: name.optional(), revision: z.int().positive().optional() }),
      z.object({ items: z.array(submission), total: z.int() }), async (tx, { limit, offset, ...where }) => {
        await get(tx, where.formId);
        return { items: await tx.formSubmission.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit, skip: offset }),
          total: await tx.formSubmission.count({ where }) };
      }),
  ],
};
