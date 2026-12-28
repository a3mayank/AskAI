import { z } from 'zod';
import { createHash } from 'node:crypto';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, reviewRecord, requireRecord, type Tx } from './operations.ts';
import { payload } from './automation-worker.ts';

const action = operations('M17', 'triggers');
const key = z.strictObject({ triggerId: name });
const eventType = z.enum(['form.submitted', 'sms.received', 'email.received', 'tag.applied', 'task.created']);
type EventType = z.output<typeof eventType>;
export const scalar = z.union([z.string().max(5000), z.number(), z.boolean()]);
export const answers = z.record(z.string().min(1).max(100), scalar);
const rule = z.strictObject({
  field: name.describe('contactId, formId, answer.<key>, tagId, title, subject or body depending on eventType'),
  operator: z.enum(['eq', 'ne', 'contains', 'gt', 'gte', 'lt', 'lte', 'present', 'absent']),
  value: scalar.optional(),
});
const conditions = z.strictObject({ mode: z.enum(['all', 'any']).default('all'), rules: z.array(rule).max(20).default([]) });
const sample = z.strictObject({ eventType, contactId: name, data: answers.default({}) });
const config = z.object({ id: name, name, eventType, enabled: z.boolean(), conditions, workflowId: name.nullable(), updatedAt: z.string() });
const firing = z.object({ id: name, triggerId: name, workflowId: name.nullable(), eventId: name, contactId: name, eventType,
  outcome: name, reason: z.string().nullable(), runId: name.nullable(), createdAt: z.string() });
const snapshot = z.array(z.object({ contactId: name, position: z.int().positive(), delay: z.int().nonnegative(), payload })).min(1).max(500);
type Input = z.output<typeof sample>;
type Config = z.output<typeof conditions>;
const keys: Record<EventType, string[]> = {
  'form.submitted': ['formId'], 'sms.received': ['body'], 'email.received': ['subject', 'body'], 'tag.applied': ['tagId'], 'task.created': ['title'],
};
function inspect(type: EventType, data: Config) {
  for (const filter of data.rules) {
    const { field, operator, value } = filter;
    const answer = type === 'form.submitted' && /^answer\.[A-Za-z][A-Za-z0-9_]{0,63}$/.test(field);
    check(answer || field === 'contactId' || keys[type].includes(field), 'Invalid event field: ' + field);
    if (operator === 'present' || operator === 'absent') check(value === undefined, 'Omit the comparison value');
    else if (['gt', 'gte', 'lt', 'lte'].includes(operator)) check(answer && typeof value === 'number', 'Ordering requires a numeric form answer');
    else if (operator === 'contains' || !answer) check(typeof value === 'string' && !!value.trim(), 'Provide a text value');
    else check(value !== undefined, 'Provide a comparison value');
  }
}
function matches(input: Input, filter: z.output<typeof rule>) {
  const actual = filter.field === 'contactId' ? input.contactId : Object.hasOwn(input.data, filter.field) ? input.data[filter.field] : undefined;
  const { value, operator } = filter;
  if (operator === 'absent') return actual === undefined;
  if (operator === 'present') return actual !== undefined;
  if (actual === undefined || typeof actual !== typeof value) return false;
  if (operator === 'eq') return actual === value;
  if (operator === 'ne') return actual !== value;
  if (operator === 'contains') return typeof actual === 'string' && actual.toLowerCase().includes(String(value).toLowerCase());
  if (typeof actual !== 'number' || typeof value !== 'number') return false;
  if (operator === 'gt') return actual > value;
  if (operator === 'gte') return actual >= value;
  if (operator === 'lt') return actual < value;
  return actual <= value;
}
async function get(tx: Tx, id: string, editing = false) {
  const row = requireRecord(await tx.eventTrigger.findUnique({ where: { id } }), 'Event trigger not found');
  check(!editing || !row.enabled, 'Disable this trigger before editing it');
  return { ...row, conditions: conditions.parse(row.conditions), eventType: eventType.parse(row.eventType) };
}
type Trigger = Awaited<ReturnType<typeof get>>;
async function workflow(tx: Tx, id: string) {
  const row = requireRecord(await tx.automation.findFirst({ where: { id, kind: 'workflow' } }), 'Workflow not found');
  check(row.status === 'listening' && !!row.eventPlan, 'Publish the workflow with eventOnly true before enabling its trigger');
  return { row, jobs: snapshot.parse(row.eventPlan) };
}
async function assess(tx: Tx, row: Trigger, event: Input) {
  const skip = (reason: string) => ({ matched: false, reason, jobs: [] });
  if (row.eventType !== event.eventType) return skip('Event type differs');
  const test = (r: z.output<typeof rule>) => matches(event, r);
  const { rules, mode } = row.conditions;
  if (rules.length && !(mode === 'all' ? rules.every(test) : rules.some(test))) return skip('Filters did not match');
  if (!row.workflowId) return skip('No workflow bound');
  const target = await tx.automation.findFirst({ where: { id: row.workflowId, kind: 'workflow' } });
  if (target?.status !== 'listening' || !target.eventPlan) return skip('Workflow is not listening');
  const jobs = snapshot.parse(target.eventPlan).filter(item => item.contactId === event.contactId);
  if (!jobs.length) return skip('Contact outside approved audience');
  if (!await tx.contact.findFirst({ where: { id: event.contactId, archivedAt: null } })) return skip('Contact inactive');
  return { matched: true, reason: 'Matched', jobs };
}

// Emit only from explicit CRM input actions. Worker writes never emit recursively.
export async function emitEvent(tx: Tx, type: EventType, id: string, contactId: string, data: Input['data']) {
  const eventId = type + ':' + id;
  const rows = await tx.eventTrigger.findMany({ where: { enabled: true, eventType: type }, orderBy: { id: 'asc' } });
  for (const item of rows) {
    const already = await tx.triggerFiring.findUnique({ where: { triggerId_eventId: { triggerId: item.id, eventId } } });
    if (already) continue;
    const row = await get(tx, item.id);
    const { matched, reason, jobs } = await assess(tx, row, { eventType: type, contactId, data });
    let runId: string | null = null;
    if (matched) {
      const now = new Date();
      const run = await tx.automation.create({ data: { kind: 'execution', parentId: row.workflowId, name: row.name,
        startsAt: now, status: 'running', contactIds: [contactId], steps: [],
        jobs: { create: jobs.map(job => ({ position: job.position, contactId, payload: job.payload,
          status: job.position === 1 ? 'pending' : 'waiting', runAt: new Date(now.getTime() + job.delay * 60000) })) } } });
      runId = run.id;
    }
    await tx.triggerFiring.create({ data: { triggerId: row.id, workflowId: row.workflowId, eventId, eventType: type,
      contactId, outcome: matched ? 'queued' : 'skipped', reason: matched ? null : reason, runId } });
  }
}
async function ready(tx: Tx, id: string) {
  const row = await get(tx, id, true);
  check(!!row.workflowId, 'Bind a workflow before enabling this trigger');
  inspect(row.eventType, row.conditions);
  const target = await workflow(tx, row.workflowId);
  return { row, target };
}
export const triggersModule: BusinessModule = {
  id: 'M17', key: 'triggers', name: 'Event Triggers', description: 'Match incoming CRM events to approved event-only workflows.',
  actions: [
    action(1, 'create', 'Create event trigger', 'Save a disabled trigger. Optional conditions use all/any rules. Publish workflows with eventOnly true before enabling.',
      z.strictObject({ name, eventType, conditions: conditions.optional(), workflowId: name.optional() }), config,
      async (tx, input) => {
        const config = conditions.parse(input.conditions ?? {});
        inspect(input.eventType, config);
        if (input.workflowId) requireRecord(await tx.automation.findFirst({ where: { id: input.workflowId, kind: 'workflow' } }), 'Workflow not found');
        return tx.eventTrigger.create({ data: { ...input, conditions: config } });
      }),
    action(2, 'get', 'Get trigger configuration', 'Read event filters, enabled state and workflow ID.', key, config, (tx, data) => get(tx, data.triggerId)),
    action(3, 'list', 'List event triggers', 'Find triggers by name, type, workflow or enabled state.',
      z.strictObject({ ...page, query: name.optional(), eventType: eventType.optional(), workflowId: name.optional(), enabled: z.boolean().optional() }),
      z.object({ items: z.array(config), total: z.int() }), async (tx, { query, limit, offset, ...filters }) => {
        const where = { ...filters, name: { contains: query } };
        return { items: await tx.eventTrigger.findMany({ where, take: limit, skip: offset, orderBy: [{ name: 'asc' }, { id: 'asc' }] }),
          total: await tx.eventTrigger.count({ where }) };
      }),
    action(4, 'set_event', 'Set trigger event type', 'Change the event of a disabled trigger and clear the previous event rules.',
      key.extend({ eventType }), config, async (tx, input) => {
        const row = await get(tx, input.triggerId, true);
        return tx.eventTrigger.update({ where: { id: row.id }, data: { eventType: input.eventType, conditions: conditions.parse({}) } });
      }),
    action(5, 'set_conditions', 'Update trigger conditions', 'Replace filters on a disabled trigger. Use formId and answer.<key> for forms. Empty rules match every event of this type.',
      key.extend({ conditions }), config, async (tx, { triggerId, conditions }) => {
        const row = await get(tx, triggerId, true);
        inspect(row.eventType, conditions);
        return tx.eventTrigger.update({ where: { id: row.id }, data: { conditions } });
      }),
    action(6, 'bind', 'Bind trigger to workflow', 'Bind a disabled trigger to an existing workflow ID.',
      key.extend({ workflowId: name }), config, async (tx, { triggerId, workflowId }) => {
        await get(tx, triggerId, true);
        requireRecord(await tx.automation.findFirst({ where: { id: workflowId, kind: 'workflow' } }), 'Workflow not found');
        return tx.eventTrigger.update({ where: { id: triggerId }, data: { workflowId } });
      }),
    action(7, 'enable', 'Enable trigger', 'After approval listen for matching events. Each event runs the previously approved steps for its contact only.',
      key, config, async (tx, input) => {
        await ready(tx, input.triggerId);
        return tx.eventTrigger.update({ where: { id: input.triggerId }, data: { enabled: true } });
      }, async (tx, data) => {
        const { row, target } = await ready(tx, data.triggerId);
        const digest = createHash('sha256').update(JSON.stringify(target.jobs)).digest('hex');
        const filters = row.conditions.rules.length ? JSON.stringify(row.conditions) : 'All events of this type';
        const summary = target.jobs.filter(j => j.position === 1).map(j => j.contactId);
        return reviewRecord(row, 'Enable trigger', row.eventType + ' · ' + filters + '\nWorkflow: ' + target.row.name +
          '\nOne run per matching event for an approved contact. Local simulation.\nEligible IDs: ' + summary.join(', ') +
          '\nSteps: ' + JSON.stringify(target.row.steps), 'Enable trigger', row.name + ' enabled.', [target.row.id, digest, target.row.updatedAt.toISOString()]);
      }),
    action(8, 'disable', 'Disable trigger', 'Stop future enrollment without cancelling existing runs.', key, config,
      async (tx, input) => {
        await get(tx, input.triggerId);
        return tx.eventTrigger.update({ where: { id: input.triggerId }, data: { enabled: false } });
      }),
    action(9, 'test', 'Test trigger with a sample event', 'Dry run even when disabled. Provide eventType, contactId and data with flat keys such as answer.budget.',
      key.extend({ event: sample }), z.object({ matched: z.boolean(), reason: name, steps: z.int(), enabled: z.boolean() }),
      async (tx, input) => {
        const row = await get(tx, input.triggerId);
        const result = await assess(tx, row, input.event);
        return { matched: result.matched, reason: result.reason, steps: result.jobs.length, enabled: row.enabled };
      }),
    action(10, 'history', 'Get trigger firing history', 'Read queued runs, event IDs and skipped reasons without replaying events.',
      key.extend(page), z.object({ items: z.array(firing), total: z.int() }), async (tx, { triggerId, offset, limit }) => {
        await get(tx, triggerId);
        const where = { triggerId };
        return { items: await tx.triggerFiring.findMany({ where, take: limit, skip: offset, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }),
          total: await tx.triggerFiring.count({ where }) };
      }),
  ],
};
