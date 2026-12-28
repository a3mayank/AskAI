import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import type { Prisma } from '../../database/generated/client.ts';
import { ActionError } from '../../registry/action.ts';
import { operations, name, date, page, check, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { messageStep, step, steps, payload } from './automation-worker.ts';
import { evaluate } from './smart-lists.ts';
import { audienceTemplate } from './templates.ts';

const campaign = operations('M15', 'campaigns');
const workflow = operations('M16', 'workflows');
const kind = z.enum(['campaign', 'workflow']);
type Kind = z.output<typeof kind>;
const campaignKey = z.strictObject({ campaignId: name });
const workflowKey = z.strictObject({ workflowId: name });
const contactIds = z.array(name).max(100);
const audience = { listId: name.optional(), contactIds: contactIds.optional() };
const status = z.enum(['draft', 'running', 'paused', 'completed', 'listening']);
const definition = z.object({ id: name, name, kind, status, startsAt: z.string().nullable(),
  contactIds, listId: name.nullable(), steps, updatedAt: z.string() });
const index = z.strictObject({ ...page, query: name.optional(), status: status.optional() });
const results = z.object({ total: z.int(), items: z.array(definition) });
const report = z.object({ total: z.int(), audience: z.int(), pending: z.int(), waiting: z.int(), skipped: z.int(),
  delivered: z.int(), completed: z.int(), failed: z.int() });
const job = z.object({ id: name, automationId: name, position: z.int(), contactId: name, status: name, runAt: z.string(), finishedAt: z.string().nullable(),
  resultId: name.nullable(), reason: z.string().nullable(), payload });
const detail = definition.extend({ report, jobs: z.array(job) });
const omitted = (data: { listId?: string; contactIds?: string[] }) => !data.listId && !data.contactIds;
type Input = { listId?: string; contactIds?: string[] };
async function get(tx: Tx, type: Kind, id: string, expected?: string) {
  const row = requireRecord(await tx.automation.findFirst({ where: { kind: type, id } }), 'Unknown ' + type);
  check(!expected || row.status === expected, 'Expected ' + expected + ', found ' + row.status);
  return { ...row, steps: steps.parse(row.steps), contactIds: contactIds.parse(row.contactIds) };
}
type Row = Awaited<ReturnType<typeof get>>;
async function audienceIds(tx: Tx, data: Input) {
  check(!!data.listId !== !!data.contactIds, 'Choose a contact smart list or explicit contact IDs');
  let ids = [...new Set(data.contactIds)];
  if (data.listId) {
    const list = requireRecord(await tx.smartList.findUnique({ where: { id: data.listId } }), 'Smart list not found');
    check(list.recordType === 'contact', 'Select a contact smart list');
    const matches = await evaluate(tx, list.id, 0, 101);
    check(matches.total <= 100, 'Narrow this audience to at most 100 contacts per local run');
    ids = matches.records.map(item => item.recordId);
  }
  check(ids.length > 0, 'Select at least one matching contact');
  const contacts = await tx.contact.findMany({ where: { id: { in: ids }, archivedAt: null }, orderBy: { id: 'asc' } });
  check(contacts.length === ids.length, 'Select existing active contacts');
  return contacts;
}
async function create(tx: Tx, type: Kind, data: Input & { name: string; startsAt?: string }) {
  if (type === 'workflow' || !omitted(data)) await audienceIds(tx, data);
  if (data.startsAt) check(Date.parse(data.startsAt) > Date.now(), 'Choose a future time with a timezone');
  return tx.automation.create({ data: { kind: type, name: data.name, steps: [], listId: data.listId,
    contactIds: [...new Set(data.contactIds)], startsAt: data.startsAt ? new Date(data.startsAt) : null } });
}
async function list(tx: Tx, type: Kind, data: z.output<typeof index>) {
  const where = { kind: type, name: { contains: data.query }, status: data.status };
  return { total: await tx.automation.count({ where }), items: await tx.automation.findMany({
    where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], take: data.limit, skip: data.offset }) };
}
function historyScope(automationId: string) {
  return { OR: [{ automationId }, { automation: { parentId: automationId } }] };
}
async function stats(tx: Tx, automationId: string) {
  const groups = await tx.automationJob.groupBy({ by: ['status'], where: historyScope(automationId), _count: { _all: true } });
  const counts = Object.fromEntries(groups.map(group => [group.status, group._count._all]));
  return { pending: 0, waiting: 0, completed: 0, delivered: 0, skipped: 0, failed: 0, ...counts,
    total: groups.reduce((sum, g) => sum + g._count._all, 0), audience: await tx.automationJob.count({ where: { ...historyScope(automationId), position: 1 } }) };
}
async function read(tx: Tx, type: Kind, id: string, offset: number, limit: number) {
  const row = await get(tx, type, id);
  const jobs = await tx.automationJob.findMany({ where: historyScope(id), skip: offset, take: limit,
    orderBy: [{ automationId: 'asc' }, { contactId: 'asc' }, { position: 'asc' }] });
  return { ...row, jobs, report: await stats(tx, id) };
}
async function edit(tx: Tx, type: Kind, id: string, data: Prisma.AutomationUncheckedUpdateInput) {
  await get(tx, type, id, 'draft');
  return tx.automation.update({ where: { id, status: 'draft' }, data });
}
async function changeSteps(tx: Tx, type: Kind, id: string, editSteps: (items: Row['steps']) => void) {
  const row = await get(tx, type, id, 'draft');
  editSteps(row.steps);
  check(row.steps.length <= 20, 'Use at most 20 steps');
  return edit(tx, type, id, { steps: row.steps });
}
async function plan(tx: Tx, row: Row) {
  check(row.steps.length > 0, 'Add at least one step');
  const people = await audienceIds(tx, row.listId ? { listId: row.listId } : { contactIds: row.contactIds });
  check(people.length * row.steps.length <= 500, 'Use at most 500 contact-step combinations per run');
  const tasks: { contactId: string; position: number; delay: number; payload: z.output<typeof payload> }[] = [];
  const lines: string[] = [];
  const fingerprints: string[] = [];
  let delay = 0;
  for (const [i, item] of row.steps.entries()) {
    delay += item.delayMinutes;
    const position = i + 1;
    const timing = position + '. ' + delay + ' min from start · ';
    if (item.type === 'message') {
      const render = await audienceTemplate(tx, item.templateId, item.values);
      const groups = new Map<string, string[]>();
      let previewLength = 0;
      for (const person of people) {
        const text = render(person);
        const channel = z.enum(['email', 'sms']).parse(text.channel);
        const email = channel === 'email';
        const address = email ? person.email : person.phone;
        check(!!address && (email ? z.email().safeParse(address).success && person.emailAllowed : person.smsAllowed),
          'Check ' + channel + ' permission and destination for ' + person.firstName + ' (' + person.id + ')');
        const snapshot = { type: 'message' as const, channel, templateVersionId: text.templateVersionId,
          body: text.body, subject: text.subject, address };
        tasks.push({ contactId: person.id, position, delay, payload: snapshot });
        const content = [text.subject, text.body].filter(Boolean).join('\n');
        if (!groups.has(content)) previewLength += content.length;
        check(previewLength <= 100000, 'Reduce message length or audience size before review');
        const destinations = groups.get(content) ?? [];
        destinations.push(address);
        groups.set(content, destinations);
      }
      for (const [text, addresses] of groups) {
        lines.push(timing + 'Simulated message to ' + addresses.join(', ') + '\n' + text);
      }
      continue;
    }
    let data: z.output<typeof payload>;
    if (item.type === 'task') {
      data = { type: 'task', title: item.title };
      lines.push(timing + 'Create task: ' + item.title);
    } else {
      const tag = requireRecord(await tx.tag.findUnique({ where: { id: item.tagId } }), 'Tag not found');
      data = { type: item.type, tagId: tag.id, label: tag.name };
      lines.push(timing + (item.type === 'add_tag' ? 'Add tag: ' : 'Remove tag: ') + tag.name);
    }
    for (const person of people) tasks.push({ contactId: person.id, position, delay, payload: data });
  }
  for (const person of people) {
    fingerprints.push([person.id, person.firstName, person.lastName, person.email, person.phone, person.updatedAt].join('|'));
  }
  const digest = createHash('sha256').update(JSON.stringify({ tasks, fingerprints, startsAt: row.startsAt })).digest('hex');
  const recipients = people.map(p => [p.firstName, p.lastName, '(' + p.id + ')'].filter(Boolean).join(' '));
  check(lines.join('\n').length <= 100000, 'Reduce the audience or message size so the approval is readable');
  return { tasks, digest, recipients, lines };
}
async function prepare(tx: Tx, type: Kind, id: string, resume = false) {
  const row = await get(tx, type, id, resume ? 'paused' : 'draft');
  if (resume) {
    const remaining = await tx.automationJob.findMany({ where: { automationId: id, status: { in: ['pending', 'waiting'] } },
      orderBy: [{ automationId: 'asc' }, { contactId: 'asc' }, { position: 'asc' }] });
    const pending = remaining.length;
    check(pending > 0, 'No pending steps');
    return { row, tasks: [], digest: createHash('sha256').update(JSON.stringify(remaining)).digest('hex'), description: 'Continue ' + pending + ' previously approved steps. Overdue steps become eligible immediately.' };
  }
  if (type === 'campaign') check(!row.startsAt || row.startsAt.getTime() > Date.now(), 'Start time has passed. Set a future schedule or clear it before approval.');
  const { tasks, digest, recipients, lines } = await plan(tx, row);
  const description = ['Local simulation · ' + recipients.length + ' contact(s) · ' + tasks.length + ' steps in total',
    'Start: ' + (row.startsAt?.toISOString() ?? 'after approval'), recipients.join(', '), ...lines].join('\n');
  return { row, tasks, digest, description };
}
async function approve(tx: Tx, type: Kind, id: string, resume = false) {
  const { row, tasks } = await prepare(tx, type, id, resume);
  const start = row.startsAt ?? new Date();
  if (!resume) {
    await tx.automationJob.createMany({ data: tasks.map(item => ({
      automationId: id, contactId: item.contactId, position: item.position, payload: item.payload,
      status: item.position === 1 ? 'pending' : 'waiting', runAt: new Date(start.getTime() + item.delay * 60000),
    })) });
  }
  return tx.automation.update({ where: { id, status: row.status }, data: { status: 'running', startsAt: start } });
}
async function review(tx: Tx, type: Kind, id: string, title: string, resume = false) {
  const { row, description, digest } = await prepare(tx, type, id, resume);
  return reviewRecord(row, title, description, title, row.name + ' queued locally.', [digest]);
}
async function pause(tx: Tx, type: Kind, id: string) {
  const row = await get(tx, type, id);
  check(row.status === 'running' || row.status === 'listening', 'Select a running automation');
  if (row.eventPlan) await tx.automation.updateMany({ where: { parentId: id, status: 'running' }, data: { status: 'paused' } });
  return tx.automation.update({ where: { id, status: row.status }, data: { status: 'paused' } });
}

export const campaignsModule: BusinessModule = {
  id: 'M15', key: 'campaigns', name: 'Campaigns', description: 'Review and run local email and SMS sequences for saved contact audiences.',
  actions: [
    campaign(1, 'create', 'Create campaign', 'Create a draft campaign with optional contactIds or contact smart list listId.',
      z.strictObject({ name, ...audience }), definition, (tx, data) => create(tx, 'campaign', data)),
    campaign(2, 'get', 'Get campaign details', 'Read audience, steps, status, performance and a page of receipts.', campaignKey.extend(page), detail,
      (tx, data) => read(tx, 'campaign', data.campaignId, data.offset, data.limit)),
    campaign(3, 'list', 'List campaigns', 'Find campaigns by name or status.', index, results, (tx, data) => list(tx, 'campaign', data)),
    campaign(4, 'set_audience', 'Set campaign audience', 'Replace the audience with contactIds or a contact smart list listId.',
      campaignKey.extend(audience), definition, async (tx, data) => {
        await audienceIds(tx, data);
        return edit(tx, 'campaign', data.campaignId, { listId: data.listId ?? null, contactIds: [...new Set(data.contactIds)] });
      }),
    campaign(5, 'add_message', 'Add campaign message step', 'Append an email or SMS template with optional values (firstName and lastName default to each contact) and delayMinutes relative to the previous message.',
      campaignKey.extend(messageStep.omit({ type: true }).shape), definition, (tx, data) =>
        changeSteps(tx, 'campaign', data.campaignId, items => {
          const { campaignId, ...input } = data;
          items.push({ type: 'message', ...input });
        })),
    campaign(6, 'schedule', 'Set campaign schedule', 'Set a future ISO start timestamp with timezone or clear with null for immediate launch after approval.',
      campaignKey.extend({ startsAt: date.nullable() }), definition, async (tx, { campaignId, startsAt }) => {
        check(!startsAt || Date.parse(startsAt) > Date.now(), 'Choose a future start time');
        return edit(tx, 'campaign', campaignId, { startsAt: startsAt ? new Date(startsAt) : null });
      }),
    campaign(7, 'launch', 'Launch campaign', 'Approve the exact current audience and locally simulated template messages. No external delivery.',
      campaignKey, definition, (tx, input) => approve(tx, 'campaign', input.campaignId),
      (tx, input) => review(tx, 'campaign', input.campaignId, 'Launch campaign')),
    campaign(8, 'pause', 'Pause campaign', 'Hold remaining work without undoing simulated deliveries.', campaignKey, definition,
      (tx, data) => pause(tx, 'campaign', data.campaignId)),
    campaign(9, 'resume', 'Resume campaign', 'Continue the original approved queue after review.', campaignKey, definition,
      (tx, data) => approve(tx, 'campaign', data.campaignId, true),
      (tx, data) => review(tx, 'campaign', data.campaignId, 'Resume campaign', true)),
    campaign(10, 'performance', 'Get campaign performance', 'Report actual local message totals by status and enrolled contact count.',
      campaignKey, report, async (tx, data) => {
        await get(tx, 'campaign', data.campaignId);
        return stats(tx, data.campaignId);
      }),
  ],
};

const position = z.int().min(1).max(20).describe('One-based step number');
const stepKey = workflowKey.extend({ position });
export const workflowsModule: BusinessModule = {
  id: 'M16', key: 'workflows', name: 'Workflows', description: 'Run one ordered sequence per selected contact with optional delays. Local messages, tasks and tags.',
  actions: [
    workflow(1, 'create', 'Create workflow', 'Define a one-time workflow with contactIds or a contact smart list listId and optional start timestamp.',
      z.strictObject({ name, ...audience, startsAt: date.optional() }), definition, (tx, data) => create(tx, 'workflow', data)),
    workflow(2, 'get', 'Get workflow definition', 'Read ordered steps, audience, status and a page of execution history.', workflowKey.extend(page), detail,
      (tx, data) => read(tx, 'workflow', data.workflowId, data.offset, data.limit)),
    workflow(3, 'list', 'List workflows', 'Search saved automations by name or status.', index, results, (tx, data) => list(tx, 'workflow', data)),
    workflow(4, 'add_step', 'Add workflow step', 'Append a task, add_tag, remove_tag or simulated message. delayMinutes is relative to the previous step.',
      workflowKey.extend({ step }), definition, (tx, data) => changeSteps(tx, 'workflow', data.workflowId, items => { items.push(data.step); })),
    workflow(5, 'update_step', 'Update workflow step', 'Replace one step by its 1-based position in a draft.',
      stepKey.extend({ step }), definition, (tx, data) => changeSteps(tx, 'workflow', data.workflowId, items => {
        check(data.position <= items.length, 'Step not found');
        items[data.position - 1] = data.step;
      })),
    workflow(6, 'remove_step', 'Remove workflow step', 'Remove a draft step by its 1-based position.',
      stepKey, definition, (tx, data) => changeSteps(tx, 'workflow', data.workflowId, items => {
        check(data.position <= items.length, 'Step not found');
        items.splice(data.position - 1, 1);
      })),
    workflow(7, 'validate', 'Validate workflow', 'Check contacts, active templates, inputs, permission, tags and task definitions without execution.',
      workflowKey, z.object({ valid: z.boolean(), errors: z.array(z.string()), contacts: z.int(), jobs: z.int() }),
      async (tx, { workflowId }) => {
        const row = await get(tx, 'workflow', workflowId);
        try {
          const result = await plan(tx, row);
          return { valid: true, errors: [], contacts: result.recipients.length, jobs: result.tasks.length };
        } catch (error) {
          if (!(error instanceof ActionError)) throw error;
          return { valid: false, errors: [error.message], contacts: 0, jobs: 0 };
        }
      }),
    workflow(8, 'publish', 'Publish workflow', 'Requires approval. Set eventOnly true for event triggers: save a frozen plan without starting it. Omit to run once. Paused plans retain their mode.',
      workflowKey.extend({ eventOnly: z.boolean().optional() }), definition,
      (tx, data) => publish(tx, data.workflowId, data.eventOnly),
      async (tx, data) => {
        const row = await get(tx, 'workflow', data.workflowId);
        if (listening(row, data.eventOnly)) {
          if (row.status === 'paused') return reviewRecord(row, 'Resume event workflow',
            'Listen for approved events again and release previously approved paused runs.', 'Resume', row.name + ' listening again.');
          const prepared = await prepare(tx, 'workflow', row.id);
          check(!row.startsAt, 'Use a workflow without a fixed start time for event triggers');
          return reviewRecord(row, 'Publish for triggers', 'No execution at publication. Each matched event starts the steps below for its contact only. Start and delays are relative to the event.\n' +
            prepared.description, 'Publish for triggers', row.name + ' ready for event triggers.', [prepared.digest]);
        }
        return review(tx, 'workflow', row.id, 'Publish workflow', row.status === 'paused');
      }),
    workflow(9, 'pause', 'Pause workflow', 'Hold outstanding executions until republished.', workflowKey, definition,
      (tx, data) => pause(tx, 'workflow', data.workflowId)),
    workflow(10, 'history', 'Get workflow execution history', 'List step status, timestamps, result IDs and skipped reasons by contact.',
      workflowKey.extend({ ...page, contactId: name.optional() }), z.object({ jobs: z.array(job), total: z.int() }),
      async (tx, { workflowId, contactId, offset, limit }) => {
        await get(tx, 'workflow', workflowId);
        const where = { ...historyScope(workflowId), contactId };
        return { jobs: await tx.automationJob.findMany({ where, skip: offset, take: limit,
          orderBy: [{ automationId: 'asc' }, { contactId: 'asc' }, { position: 'asc' }] }), total: await tx.automationJob.count({ where }) };
      }),
  ],
};
function listening(row: Row, eventOnly?: boolean) {
  if (row.status === 'paused') {
    check(eventOnly === undefined || eventOnly === !!row.eventPlan, 'Cannot change the mode of an approved workflow');
    return !!row.eventPlan;
  }
  return !!eventOnly;
}

async function publish(tx: Tx, id: string, eventOnly?: boolean) {
  const row = await get(tx, 'workflow', id);
  if (!listening(row, eventOnly)) return approve(tx, 'workflow', id, row.status === 'paused');
  if (row.status === 'paused') {
    await tx.automation.updateMany({ where: { parentId: id, status: 'paused' }, data: { status: 'running' } });
  } else {
    check(!row.startsAt, 'Choose a workflow without a fixed start time for event triggers');
    const { tasks } = await prepare(tx, 'workflow', id);
    return tx.automation.update({ where: { id, status: 'draft' }, data: { eventPlan: tasks, status: 'listening' } });
  }
  return tx.automation.update({ where: { id, status: 'paused' }, data: { status: 'listening' } });
}
