import { z } from 'zod';
import type { PrismaClient } from '../../database/generated/client.ts';
import { dispatchDraft, thread } from './delivery.ts';
import { ActionError } from '../../registry/action.ts';
import { check, name, type Tx } from './operations.ts';

const timing = { delayMinutes: z.int().min(0).max(525600).default(0).describe('Minutes after the previous step or the initial start') };
export const messageStep = z.strictObject({
  type: z.literal('message'), templateId: name.describe('Active SMS or email template ID; firstName and lastName default to the contact.'), ...timing,
  values: z.record(z.string(), z.union([z.string().max(5000), z.boolean(), z.number()])).default({}),
});
export const step = z.discriminatedUnion('type', [
  messageStep,
  z.strictObject({ type: z.literal('task'), title: name, ...timing }),
  z.strictObject({ type: z.enum(['add_tag', 'remove_tag']), tagId: name, ...timing }),
]);
export const steps = z.array(step).max(20);
export const payload = z.discriminatedUnion('type', [
  z.object({ type: z.literal('message'), channel: z.enum(['email', 'sms']), address: z.string().nullable(),
    templateVersionId: name, subject: z.string().nullable(), body: z.string() }),
  z.object({ type: z.literal('task'), title: name }),
  z.object({ type: z.enum(['add_tag', 'remove_tag']), tagId: name, label: name }),
]);
type Payload = z.output<typeof payload>;
async function perform(tx: Tx, contactId: string, item: Payload) {
  const person = await tx.contact.findUnique({ where: { id: contactId } });
  if (!person || person.archivedAt) return { status: 'skipped', reason: 'Contact inactive' };
  if (item.type === 'task') {
    const task = await tx.task.create({ data: { title: item.title, contactId } });
    return { status: 'completed', resultId: task.id };
  }
  if (item.type === 'message') {
    const email = item.channel === 'email';
    const destination = email ? person.email : person.phone;
    if (!destination || destination !== item.address || !(email ? person.emailAllowed : person.smsAllowed)) {
      return { status: 'skipped', reason: 'Destination changed or permission withdrawn' };
    }
    const inbox = await thread(tx, contactId, item.channel);
    const draft = await tx.crmEntry.create({ data: { threadId: inbox.id, direction: 'outbound', status: 'draft',
      body: item.body, subject: item.subject, templateVersionId: item.templateVersionId,
      email: email ? destination : null, phone: email ? null : destination } });
    const result = await dispatchDraft(tx, draft.id, item.channel);
    check(result.status === 'delivered', 'Local delivery was blocked');
    return { status: 'delivered', resultId: draft.id };
  }
  const tag = await tx.tag.findUnique({ where: { id: item.tagId } });
  if (!tag || tag.name !== item.label) return { status: 'skipped', reason: 'Tag changed or removed' };
  const link = { tagId: item.tagId, recordType: 'contact', recordId: contactId };
  if (item.type === 'add_tag') await tx.tagLink.upsert({ where: { tagId_recordType_recordId: link }, create: link, update: {} });
  else await tx.tagLink.deleteMany({ where: link });
  return { status: 'completed', resultId: tag.id };
}

async function processJob(tx: Tx, id: string, now: Date, failure?: string) {
  const job = await tx.automationJob.findFirst({ where: { ...dueFilter(now), id } });
  if (!job) return;
  const { automationId, contactId, position } = job;
  const result = failure ? { status: 'failed', reason: failure } : await perform(tx, contactId, payload.parse(job.payload));
  await tx.automationJob.update({ where: { id, status: 'pending' }, data: { ...result, finishedAt: now } });
  if (failure) {
    await tx.automationJob.updateMany({ where: { automationId, contactId, status: 'waiting' },
      data: { status: 'skipped', reason: 'An earlier step failed', finishedAt: now } });
  } else {
    await tx.automationJob.updateMany({ where: { automationId, contactId, position: position + 1, status: 'waiting' }, data: { status: 'pending' } });
  }
  const unfinished = await tx.automationJob.count({ where: { automationId, status: { in: ['pending', 'waiting'] } } });
  if (!unfinished) await tx.automation.update({ where: { id: automationId }, data: { status: 'completed' } });
}
function dueFilter(now: Date) {
  return { status: 'pending', runAt: { lte: now }, automation: { status: 'running' } };
}

// Each effect, its receipt and release of the next step commit together.
export async function processAutomations(db: PrismaClient, now = new Date()) {
  const due = await db.automationJob.findMany({ where: dueFilter(now), orderBy: [{ runAt: 'asc' }, { id: 'asc' }], take: 100, select: { id: true } });
  for (const { id } of due) {
    try {
      await db.$transaction(tx => processJob(tx, id, now));
    } catch (cause) {
      // Roll back partial effects first. Leave transient database errors pending for retry.
      if (!(cause instanceof z.ZodError || cause instanceof ActionError)) throw cause;
      const reason = cause instanceof ActionError ? cause.message : 'Invalid saved step data';
      await db.$transaction(tx => processJob(tx, id, now, reason));
    }
  }
}
