import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, page, check, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { recordType, describe } from './record-links.ts';

const action = operations('M10', 'custom_fields');
const identifier = z.strictObject({ fieldId: name });
const kind = z.enum(['text', 'number', 'boolean', 'date', 'dropdown']);
const option = z.object({ label: name, retired: z.boolean() });
const validation = z.strictObject({
  min: z.number().optional(), max: z.number().optional(), maxLength: z.int().positive().max(5000).optional(),
});
const helpText = z.string().trim().max(2000);
const value = z.union([z.string().max(5000), z.number(), z.boolean()]);
const definition = z.object({
  id: name, label: name, recordType, type: kind, helpText, options: z.array(option), validation,
  archivedAt: z.string().nullable(), updatedAt: z.string(), _count: z.object({ values: z.int() }),
});
const include = { _count: { select: { values: true } } };
const normalize = (text: string) => text.normalize('NFKC').trim().toLowerCase();
export async function getField(tx: Tx, id: string, active = true) {
  const row = requireRecord(await tx.customField.findUnique({ where: { id }, include }), 'Custom field not found');
  check(!active || !row.archivedAt, 'This field is archived. Update any list rules using it.');
  return row;
}
type Field = Awaited<ReturnType<typeof getField>>;
async function labelKey(tx: Tx, recordType: string, label: string, id?: string) {
  const normalizedLabel = normalize(label);
  const existing = await tx.customField.findUnique({ where: { recordType_normalizedLabel: { recordType, normalizedLabel } } });
  check(!existing || existing.id === id, 'That field label is already in use for this module');
  return normalizedLabel;
}
function validateRules(type: string, rules: z.output<typeof validation>) {
  check(type === 'number' || (rules.min === undefined && rules.max === undefined), 'Numeric bounds require a number field');
  check(type === 'text' || rules.maxLength === undefined, 'Length applies to text fields only');
  check(rules.min === undefined || rules.max === undefined || rules.min <= rules.max, 'Minimum exceeds maximum');
}
function verify(row: Field, input: unknown) {
  const rules = validation.parse(row.validation);
  switch (row.type) {
    case 'number':
      check(typeof input === 'number' && input >= (rules.min ?? -Infinity) && input <= (rules.max ?? Infinity), 'Enter a number within the allowed range');
      break;
    case 'text':
      check(typeof input === 'string' && !!input.trim() && input.length <= (rules.maxLength ?? 5000), 'Enter nonempty text within the allowed length');
      break;
    case 'boolean': check(typeof input === 'boolean', 'Use true or false'); break;
    case 'date': check(z.iso.date().safeParse(input).success, 'Use a valid YYYY-MM-DD date'); break;
    case 'dropdown': check(z.array(option).parse(row.options).some(o => !o.retired && o.label === input), 'Select an active dropdown option'); break;
    default: check(false, 'Unknown field type');
  }
}
export const customFieldsModule: BusinessModule = {
  id: 'M10', key: 'custom_fields', name: 'Custom Fields', description: 'Define typed attributes and save CRM record values.',
  actions: [
    action(1, 'create', 'Create custom field', 'Define a text, number, boolean, date or dropdown field for a singular record type.',
      z.strictObject({ recordType, label: name, type: kind, helpText: helpText.optional(), validation: validation.default({}), options: z.array(name).max(100).default([]) }),
      definition, async (tx, data) => {
        validateRules(data.type, data.validation);
        check(data.type === 'dropdown' || !data.options.length, 'Only dropdown fields have options');
        check(new Set(data.options.map(normalize)).size === data.options.length, 'Option labels must be distinct');
        const normalizedLabel = await labelKey(tx, data.recordType, data.label);
        return tx.customField.create({ data: { ...data, normalizedLabel, options: data.options.map(label => ({ label, retired: false })) }, include });
      }),
    action(2, 'get', 'Get field definition', 'Read field configuration and a page of saved record values. Filter by recordId if needed.',
      identifier.extend({ ...page, recordId: name.optional() }), definition.extend({ values: z.array(z.object({ recordId: name, recordName: z.string(), value })), total: z.int() }),
      async (tx, { fieldId, recordId, offset, limit }) => {
        const row = await getField(tx, fieldId, false);
        const where = { fieldId, recordId };
        const values = await tx.fieldValue.findMany({ where, orderBy: { recordId: 'asc' }, skip: offset, take: limit });
        return { ...row, total: await tx.fieldValue.count({ where }), values: await Promise.all(values.map(async item => ({
          ...await describe(tx, { recordType: recordType.parse(row.recordType), recordId: item.recordId }), value: item.value,
        }))) };
      }),
    action(3, 'list', 'List fields for module', 'Find field IDs and types by singular record type or label.',
      z.strictObject({ ...page, recordType: recordType.optional(), query: name.optional(), includeArchived: z.boolean().default(false) }),
      z.object({ fields: z.array(definition), total: z.int() }), async (tx, input) => {
        const where = { recordType: input.recordType, archivedAt: input.includeArchived ? undefined : null,
          normalizedLabel: { contains: input.query ? normalize(input.query) : undefined } };
        return { fields: await tx.customField.findMany({ where, include, take: input.limit, skip: input.offset,
          orderBy: [{ recordType: 'asc' }, { normalizedLabel: 'asc' }] }), total: await tx.customField.count({ where }) };
      }),
    action(4, 'rename', 'Rename field label', 'Change the label without changing field IDs or saved values.',
      identifier.extend({ label: name }), definition, async (tx, { fieldId, label }) => {
        const row = await getField(tx, fieldId);
        const normalizedLabel = await labelKey(tx, row.recordType, label, fieldId);
        return tx.customField.update({ where: { id: fieldId }, data: { label, normalizedLabel }, include });
      }),
    action(5, 'set_help', 'Update field help text', 'Set instructions or clear them with an empty string.',
      identifier.extend({ helpText }), definition, async (tx, { fieldId, helpText }) => {
        await getField(tx, fieldId);
        return tx.customField.update({ where: { id: fieldId }, data: { helpText }, include });
      }),
    action(6, 'set_validation', 'Set field validation rules', 'Replace numeric min/max or text maxLength rules. Existing values must comply.',
      identifier.extend({ validation }), definition, async (tx, { fieldId, validation }) => {
        const row = await getField(tx, fieldId);
        validateRules(row.type, validation);
        if (row.type === 'number' || row.type === 'text') {
          for (const item of await tx.fieldValue.findMany({ where: { fieldId }, select: { value: true } })) verify({ ...row, validation }, item.value);
        }
        return tx.customField.update({ where: { id: fieldId }, data: { validation }, include });
      }),
    action(7, 'add_option', 'Add dropdown option', 'Add a unique choice to a dropdown field.',
      identifier.extend({ option: name }), definition, async (tx, data) => {
        const row = await getField(tx, data.fieldId);
        const options = z.array(option).parse(row.options);
        check(row.type === 'dropdown' && options.length < 100, 'Choose a dropdown with fewer than 100 options');
        check(!options.some(o => normalize(o.label) === normalize(data.option)), 'Option already exists');
        return tx.customField.update({ where: { id: row.id }, data: { options: [...options, { label: data.option, retired: false }] }, include });
      }),
    action(8, 'retire_option', 'Retire dropdown option', 'Prevent future selection and retain previous values.',
      identifier.extend({ option: name }), definition, async (tx, data) => {
        const row = await getField(tx, data.fieldId);
        const options = z.array(option).parse(row.options);
        const target = requireRecord(options.find(o => o.label === data.option) ?? null, 'Option not found');
        target.retired = true;
        return tx.customField.update({ where: { id: row.id }, data: { options }, include });
      }),
    action(9, 'set_value', 'Set record field value', 'Save a typed value on the matching record. Use null to clear, ISO YYYY-MM-DD for dates.',
      identifier.extend({ recordId: name, value: value.nullable() }), z.object({ fieldId: name, recordId: name, value: value.nullable() }),
      async (tx, data) => {
        const row = await getField(tx, data.fieldId);
        const { fieldId, recordId, value } = data;
        await describe(tx, { recordType: recordType.parse(row.recordType), recordId }, true);
        const key = { fieldId, recordId };
        if (value === null) await tx.fieldValue.deleteMany({ where: key });
        else {
          verify(row, value);
          await tx.fieldValue.upsert({ where: { fieldId_recordId: key }, create: { ...key, value }, update: { value } });
        }
        return data;
      }),
    action(10, 'archive', 'Archive custom field', 'Hide a field and retain historical values after confirmation. Remove dependent smart list filters first.',
      identifier, definition, async (tx, { fieldId }) => {
        await canArchive(tx, fieldId);
        return tx.customField.update({ where: { id: fieldId }, data: { archivedAt: new Date() }, include });
      }, async (tx, { fieldId }) => {
        const row = await canArchive(tx, fieldId);
        return reviewRecord({ ...row, name: row.label }, 'Archive custom field', 'Hide this ' + row.recordType + ' field and retain ' + row._count.values + ' saved values.',
          'Archive field', row.label + ' archived.');
      }),
  ],
};
async function canArchive(tx: Tx, id: string) {
  const row = await getField(tx, id);
  const lists = await tx.smartList.findMany({ where: { recordType: row.recordType } });
  for (const list of lists) {
    check(!z.array(z.object({ field: z.string() })).parse(list.rules).some(r => r.field === 'custom:' + id), 'Update the rules of ' + list.name + ' before archiving this field');
  }
  return row;
}
