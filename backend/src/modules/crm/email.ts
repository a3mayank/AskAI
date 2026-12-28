import { emitEvent } from './triggers.ts';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, date, page, reviewRecord, type Tx } from './operations.ts';
import { entry } from './conversations.ts';
import { getContact, updateContact } from './contacts/contact.service.ts';
import { dispatchDraft, getMessage, include, pendingDraft, thread, wire } from './delivery.ts';
import { emailSubject, personalization, renderTemplate } from './templates.ts';

const action = operations('M13', 'email');
const identifier = z.strictObject({ emailId: name.describe('CRM email message ID, not an address') });
const scheduled = identifier.extend({ scheduledAt: date });
const compose = z.strictObject({ contactId: name, subject: emailSubject,
  body: z.string().min(1).max(20000).refine(text => !!text.trim(), 'Enter a message') });
const details = entry.extend({
  thread: z.object({ contactId: name }), simulated: z.literal(true), email: z.string(), subject: z.string(),
});
const status = details.pick({ id: true, status: true, simulated: true, scheduledAt: true, updatedAt: true });
const get = (tx: Tx, id: string) => getMessage(tx, id, 'email');
async function address(tx: Tx, contactId: string, outbound: boolean) {
  const contact = await getContact(tx, contactId, true);
  check(!outbound || contact.emailAllowed, 'This contact unsubscribed from email');
  check(!!contact.email && z.email().safeParse(contact.email).success, 'Select a contact with a valid email address');
  return contact.email;
}
function dispatch(number: number, later: boolean) {
  const title = later ? 'Schedule email' : 'Send email';
  return action(number, later ? 'schedule' : 'send', title,
    'Simulate local delivery of a saved email draft. Approval required.' + (later ? ' Use a future timestamp with timezone.' : ''),
    later ? scheduled : identifier, details, async (tx, data) => {
      const time = 'scheduledAt' in data ? date.parse(data.scheduledAt) : undefined;
      return dispatchDraft(tx, data.emailId, 'email', time);
    }, async (tx, data) => {
      const time = 'scheduledAt' in data ? date.parse(data.scheduledAt) : undefined;
      const { row, contact } = await pendingDraft(tx, data.emailId, 'email', time);
      const recipient = [contact.firstName, contact.lastName, row.email].filter(Boolean).join(' ');
      const timing = time ? 'scheduled for ' + time : 'delivered now';
      return reviewRecord({ id: row.id, name: recipient, updatedAt: row.updatedAt }, title,
        'Local simulation only · ' + timing + '\nSubject: ' + row.subject + '\n\n' + row.body,
        title, 'Simulated email ' + timing + ' for ' + recipient + '.', [contact.id, contact.updatedAt.toISOString(), row.threadId]);
    });
}
export const emailModule: BusinessModule = {
  id: 'M13', key: 'email', name: 'Email', description: 'Prepare and track simulated email. No external mail provider.',
  actions: [
    action(1, 'draft', 'Draft email', 'Prepare plain text using contactId with subject and body, or templateId and values. Returns a draft ID. Does not send.',
      z.union([compose, personalization.extend({ contactId: name })]), details, async (tx, input) => {
        const email = await address(tx, input.contactId, true);
        const content = 'templateId' in input ? await renderTemplate(tx, input, 'email') : input;
        const inbox = await thread(tx, input.contactId, 'email');
        return wire(await tx.crmEntry.create({ data: { threadId: inbox.id, direction: 'outbound', status: 'draft',
          email, subject: content.subject, body: content.body, templateVersionId: 'templateVersionId' in content ? content.templateVersionId : null }, include }));
      }),
    action(2, 'preview', 'Preview email', 'Review the saved draft recipient, rendered plain text, subject and current permission before approval.',
      identifier, details.extend({ canSend: z.boolean() }), async (tx, { emailId }) => {
        const row = await get(tx, emailId);
        check(row.status === 'draft', 'Choose an email draft');
        const person = await getContact(tx, row.thread.contactId);
        return { ...wire(row), canSend: !person.archivedAt && person.emailAllowed && person.email === row.email };
      }),
    dispatch(3, false), dispatch(4, true),
    action(5, 'cancel', 'Cancel scheduled email', 'Cancel a scheduled local email before delivery.', identifier, details,
      async (tx, { emailId }) => {
        const row = await get(tx, emailId);
        check(row.status === 'scheduled', 'Only scheduled email can be cancelled');
        return wire(await tx.crmEntry.update({ where: { id: emailId, status: 'scheduled' }, data: { status: 'cancelled' }, include }));
      }),
    action(6, 'get', 'Get email details', 'Read the address, subject, body, state and timestamps of an email.', identifier, details,
      async (tx, input) => wire(await get(tx, input.emailId))),
    action(7, 'search', 'Search email messages', 'Find simulated emails by address, subject, text, direction, state, contact or CRM conversation.',
      z.strictObject({ ...page, contactId: name.optional(), conversationId: name.optional(), query: name.optional(),
        status: z.enum(['draft', 'scheduled', 'delivered', 'received', 'blocked', 'cancelled']).optional(),
        direction: z.enum(['inbound', 'outbound']).optional() }),
      z.object({ messages: z.array(details), total: z.int() }), async (tx, { query, limit, offset, contactId, conversationId, status, direction }) => {
        const where = { status, thread: { channel: 'email', contactId }, direction: direction ?? { not: 'internal' }, threadId: conversationId,
          OR: query ? [{ email: { contains: query } }, { subject: { contains: query } }, { body: { contains: query } }] : undefined };
        const rows = await tx.crmEntry.findMany({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit, include });
        return { messages: rows.map(wire), total: await tx.crmEntry.count({ where }) };
      }),
    action(8, 'status', 'Get email delivery status', 'Check the local status and scheduled time of a simulated email.', identifier, status,
      async (tx, input) => wire(await get(tx, input.emailId))),
    action(9, 'receive', 'Receive simulated inbound email', 'Simulate an incoming customer email in the CRM inbox without accessing a mailbox.',
      compose, details, async (tx, input) => {
        const email = await address(tx, input.contactId, false);
        const row = await thread(tx, input.contactId, 'email');
        await tx.crmThread.update({ where: { id: row.id }, data: { unread: true, unanswered: true, closedAt: null } });
        const saved = await await tx.crmEntry.create({ data: { threadId: row.id, direction: 'inbound', status: 'received',
          email, subject: input.subject, body: input.body }, include });
        await emitEvent(tx, 'email.received', saved.id, input.contactId, { subject: input.subject, body: input.body });
        return wire(saved);
      }),
    action(10, 'unsubscribe', 'Record email unsubscribe', 'Disable email and cancel pending scheduled emails for the specified contact.',
      z.strictObject({ contactId: name }), z.object({ contactId: name, emailAllowed: z.literal(false) }),
      async (tx, { contactId }) => {
        await updateContact(tx, contactId, { emailAllowed: false }, 'email_unsubscribe');
        return { contactId, emailAllowed: false };
      }),
  ],
};
