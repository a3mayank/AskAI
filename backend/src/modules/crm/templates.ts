import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M14', 'templates');
const channel = z.enum(['email', 'sms']);
const key = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,63}$/).refine(k => !Object.hasOwn(Object.prototype, k), 'Choose a different variable name');
const variables = z.array(key).max(50);
export const emailSubject = z.string().min(1).max(250).regex(/^[^\r\n]+$/).refine(text => !!text.trim(), 'Enter a subject');
const body = z.string().min(1).max(20000).refine(text => !!text.trim(), 'Body cannot be blank');
const content = z.strictObject({ subject: emailSubject.nullable(), body, variables });
const revision = z.object({ ...content.shape, id: name, version: z.int(), createdAt: z.string() });
const info = z.object({ id: name, name, channel, version: z.int(), updatedAt: z.string(), archivedAt: z.string().nullable() });
const definition = info.extend({ current: revision });
const identifier = z.strictObject({ templateId: name });
export const personalization = identifier.extend({
  values: z.record(key, z.union([z.string().max(5000), z.number(), z.boolean()])).default({}),
  expectedVersion: z.int().positive().optional(),
});
type Content = z.output<typeof content>;
type Data = z.output<typeof personalization>;
const token = /{{\s*([A-Za-z][A-Za-z0-9_]{0,63})\s*}}/g;

function slots(text: string) {
  check(!/[{}]{2}/.test(text.replace(token, '')), 'Use double braces around simple variable names like {{firstName}}');
  return [...new Set([...text.matchAll(token)].map(match => match[1]!))];
}
function inspect(channel: string, data: Content) {
  if (channel === 'email') check(!!data.subject, 'Email requires a subject');
  else check(data.subject === null && data.body.length <= 5000, 'SMS requires no subject and at most 5000 characters');
  const used = [...new Set([...slots(data.subject ?? ''), ...slots(data.body)])];
  check(used.length <= 50 && used.every(v => key.safeParse(v).success), 'Use at most 50 valid variable names');
  check(new Set(data.variables).size === data.variables.length, 'Variable names must be distinct');
  check(used.every(v => data.variables.includes(v)), 'Declare all placeholders in the content');
}
async function current(tx: Tx, id: string, active = true) {
  const row = requireRecord(await tx.messageTemplate.findUnique({ where: { id },
    include: { versions: { orderBy: { version: 'desc' }, take: 1 } } }), 'Template not found');
  check(!active || !row.archivedAt, 'Template is archived');
  const { versions, ...metadata } = row;
  const latest = requireRecord(versions[0] ?? null, 'No saved template version');
  return { ...metadata, current: revision.parse({ ...latest, createdAt: latest.createdAt.toISOString() }) };
}
async function create(tx: Tx, label: string, type: z.output<typeof channel>, data: Content) {
  inspect(type, data);
  const normalizedName = label.normalize('NFKC').trim().toLowerCase();
  check(!await tx.messageTemplate.findUnique({ where: { channel_normalizedName: { channel: type, normalizedName } } }), 'Template name already exists in this channel');
  const row = await tx.messageTemplate.create({ data: { channel: type, name: label, normalizedName,
    versions: { create: { ...data, version: 1 } } } });
  return current(tx, row.id);
}
async function save(tx: Tx, id: string, data: Content, expected?: number) {
  const row = await current(tx, id);
  check(expected === undefined || expected === row.version, 'Template changed. Get its latest version first.');
  inspect(row.channel, data);
  const version = row.version + 1;
  await tx.messageTemplate.update({ where: { id, version: row.version }, data: { version, versions: { create: { ...data, version } } } });
  return current(tx, id);
}
function validate(data: Content, values: Data['values']) {
  const used = new Set([...slots(data.subject ?? ''), ...slots(data.body)]);
  const missing = [...used].filter(k => !Object.hasOwn(values, k) || !String(values[k]).trim());
  const unknown = Object.keys(values).filter(k => !data.variables.includes(k));
  return { valid: !missing.length && !unknown.length, missing, unknown };
}
async function resolve(tx: Tx, data: Data) {
  const row = await current(tx, data.templateId);
  check(data.expectedVersion === undefined || data.expectedVersion === row.version, 'Template changed. Preview again.');
  return row;
}
export async function renderTemplate(tx: Tx, data: Data, expectedChannel?: 'sms' | 'email') {
  const row = await resolve(tx, data);
  check(!expectedChannel || expectedChannel === row.channel, 'Choose a template for the correct channel');
  return renderRevision(row, data.values);
}

export async function audienceTemplate(tx: Tx, templateId: string, values: Data['values']) {
  const row = await current(tx, templateId);
  const declared = new Set(row.current.variables);
  return (person: { firstName: string; lastName: string | null }) => {
    const bindings = { ...values };
    if (declared.has('firstName') && !Object.hasOwn(values, 'firstName')) bindings.firstName = person.firstName;
    if (declared.has('lastName') && !Object.hasOwn(values, 'lastName')) bindings.lastName = person.lastName ?? '';
    return renderRevision(row, bindings);
  };
}

function renderRevision(row: Awaited<ReturnType<typeof current>>, values: Data['values']) {
  const report = validate(row.current, values);
  check(report.valid, 'Missing variables: ' + report.missing.join(', ') + '. Unknown variables: ' + report.unknown.join(', '));
  function render(text: string, max: number) {
    let remaining = max;
    // Reject oversized substitutions before allocating the expanded message.
    return text.replace(token, (_, key: string) => {
      const replacement = String(values[key]);
      remaining -= replacement.length;
      check(remaining >= 0, 'Rendered content is too long');
      return replacement;
    });
  }
  const rendered = { templateId: row.id, templateVersionId: row.current.id, version: row.version, channel: row.channel,
    subject: row.current.subject === null ? null : render(row.current.subject, 250), body: render(row.current.body, row.channel === 'sms' ? 5000 : 20000) };
  check(!rendered.subject || emailSubject.safeParse(rendered.subject).success, 'Rendered subject must be one line of at most 250 characters');
  check(!!rendered.body.trim() && rendered.body.length <= (row.channel === 'sms' ? 5000 : 20000), 'Rendered message is empty or too long');
  return rendered;
}
export const templatesModule: BusinessModule = {
  id: 'M14', key: 'templates', name: 'Message Templates', description: 'Reusable plain text for email and SMS with variables and version history.',
  actions: [
    action(1, 'create', 'Create message template', 'Use {{firstName}} placeholders. Email requires subject, SMS omits it. Variables default to the detected placeholders.',
      z.strictObject({ name, channel, subject: emailSubject.optional(), body, variables: variables.optional() }), definition,
      (tx, data) => create(tx, data.name, data.channel, { subject: data.subject ?? null, body: data.body,
        variables: data.variables ?? [...new Set([...slots(data.subject ?? ''), ...slots(data.body)])] })),
    action(2, 'get', 'Get template', 'Read the current version and a page of previous revisions, newest first, including archived templates.',
      identifier.extend(page), definition.extend({ versions: z.array(revision) }), async (tx, { templateId, offset, limit }) => ({
        ...await current(tx, templateId, false),
        versions: await tx.templateVersion.findMany({ where: { templateId }, orderBy: { version: 'desc' }, skip: offset, take: limit }),
      })),
    action(3, 'search', 'Search templates', 'Find templates by name, channel or current message text. Archived items are hidden by default.',
      z.strictObject({ ...page, query: name.optional(), channel: channel.optional(), includeArchived: z.boolean().default(false) }),
      z.object({ templates: z.array(definition), total: z.int() }), async (tx, input) => {
        const rows = await tx.messageTemplate.findMany({ where: { channel: input.channel, archivedAt: input.includeArchived ? undefined : null },
          orderBy: [{ name: 'asc' }, { id: 'asc' }], include: { versions: { orderBy: { version: 'desc' }, take: 1 } } });
        const query = input.query?.toLowerCase();
        const matches = rows.map(({ versions, ...row }) => ({ ...row, current: versions[0]! }))
          .filter(r => !query || [r.name, r.current.subject, r.current.body].some(t => t?.toLowerCase().includes(query)));
        return { templates: matches.slice(input.offset, input.offset + input.limit), total: matches.length };
      }),
    action(4, 'update', 'Update template content', 'Save a new subject or body revision. Provide variables together with new placeholders if needed.',
      identifier.extend({ subject: emailSubject.optional(), body: body.optional(), variables: variables.optional(), expectedVersion: z.int().positive().optional() }),
      definition, async (tx, data) => {
        check(!!data.subject || !!data.body, 'Provide subject or body');
        const row = await current(tx, data.templateId);
        return save(tx, row.id, { subject: data.subject ?? row.current.subject, body: data.body ?? row.current.body,
          variables: data.variables ?? row.current.variables }, data.expectedVersion);
      }),
    action(5, 'archive', 'Archive template', 'Hide the template after review. Keep revisions and previously created drafts.',
      identifier, definition, async (tx, { templateId }) => {
        await current(tx, templateId);
        await tx.messageTemplate.update({ where: { id: templateId }, data: { archivedAt: new Date() } });
        return current(tx, templateId, false);
      }, async (tx, { templateId }) => {
        const row = await current(tx, templateId);
        return reviewRecord(row, 'Archive template', 'Hide this ' + row.channel + ' template and keep its history and drafts.', 'Archive template', row.name + ' archived.', [row.current.id]);
      }),
    action(6, 'duplicate', 'Duplicate template', 'Copy the latest content and variables into a new named template.',
      identifier.extend({ name }), definition, async (tx, input) => {
        const row = await current(tx, input.templateId);
        return create(tx, input.name, channel.parse(row.channel), content.parse({ subject: row.current.subject, body: row.current.body, variables: row.current.variables }));
      }),
    action(7, 'define_variables', 'Define template variables', 'Replace declared variable names. Keep every placeholder used by the subject or body.',
      identifier.extend({ variables }), definition, async (tx, data) => {
        const row = await current(tx, data.templateId);
        return save(tx, row.id, { subject: row.current.subject, body: row.current.body, variables: data.variables });
      }),
    action(8, 'validate', 'Validate template variables', 'Check supplied values for missing or unknown keys without writing a message.',
      personalization, z.object({ valid: z.boolean(), missing: z.array(key), unknown: z.array(key) }),
      async (tx, data) => validate((await resolve(tx, data)).current, data.values)),
    action(9, 'render', 'Render template with sample data', 'Substitute provided values into the current template without creating a draft or sending.',
      personalization, z.object({ templateId: name, templateVersionId: name, version: z.int(), channel, subject: emailSubject.nullable(), body }),
      (tx, input) => renderTemplate(tx, input)),
    action(10, 'restore', 'Restore template version', 'Restore a historical version as a new revision after review. Existing drafts are unchanged.',
      identifier.extend({ version: z.int().positive() }), definition, async (tx, input) => {
        const { row, previous } = await prior(tx, input);
        return save(tx, row.id, previous, row.version);
      }, async (tx, input) => {
        const { row, previous } = await prior(tx, input);
        return reviewRecord(row, 'Restore template', 'Restore version ' + input.version + ' as version ' + (row.version + 1) + '?\n' +
          [previous.subject, previous.body].filter(Boolean).join('\n'), 'Restore version', row.name + ' restored.', [row.current.id]);
      }),
  ],
};
async function prior(tx: Tx, data: { templateId: string; version: number }) {
  const row = await current(tx, data.templateId);
  check(data.version < row.version, 'Select an earlier version');
  const previous = requireRecord(await tx.templateVersion.findUnique({ where: { templateId_version: data } }), 'Revision not found');
  return { row, previous: content.parse({ subject: previous.subject, body: previous.body, variables: previous.variables }) };
}
