import { emitEvent } from './triggers.ts';
import { dispatchDraft, getMessage, include, pendingDraft, processDueMessages, thread, wire } from './delivery.ts';
import { personalization, renderTemplate } from './templates.ts';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import type { PrismaClient } from '../../database/generated/client.ts';
import { operations, check, name, date, page, reviewRecord, type Tx } from './operations.ts';
import { entry } from './conversations.ts';
import { getContact, updateContact } from './contacts/contact.service.ts';

const action = operations('M12', 'sms');
const identifier = z.strictObject({ smsId: name });
const body = z.string().min(1).max(5000).refine(text => !!text.trim(), 'Enter message text');
const compose = z.strictObject({ contactId: name, body });
const scheduled = identifier.extend({ scheduledAt: date });
const details = entry.extend({ thread: z.object({ contactId: name }), simulated: z.literal(true) });

const encoding = z.object({ encoding: z.enum(['GSM-7', 'UCS-2']), units: z.int(), segments: z.int(), remaining: z.int() });
const gsm = new Set("@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !\"#¤%&'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà");
const extended = new Set('^{}\\[~]|€\f');

export function segments(text: string) {
  const chars = [...text];
  const basic = chars.every(c => gsm.has(c) || extended.has(c));
  const widths = chars.map(c => basic ? (extended.has(c) ? 2 : 1) : c.length);
  const units = widths.reduce((sum, w) => sum + w, 0);
  const single = basic ? 160 : 70;
  const capacity = units <= single ? single : basic ? 153 : 67;
  let remaining = capacity;
  let segments = 1;
  for (const width of widths) {
    if (width > remaining) { segments++; remaining = capacity; }
    remaining -= width;
  }
  return { encoding: basic ? 'GSM-7' : 'UCS-2', units, segments, remaining };
}
function get(tx: Tx, id: string) { return getMessage(tx, id, 'sms'); }
export function processDueSms(db: PrismaClient, now = new Date()) {
  return processDueMessages(db, 'sms', now);
}
async function optOut(tx: Tx, contactId: string) {
  await updateContact(tx, contactId, { smsAllowed: false }, 'sms_opt_out');
  return { contactId, smsAllowed: false };
}
function dispatch(number: number, later: boolean) {
  const title = later ? 'Schedule SMS' : 'Send SMS';
  return action(number, later ? 'schedule' : 'send', title,
    'Use an existing draft ID. Simulated SMS only. Requires approval.' + (later ? ' Supply a future timestamp with timezone.' : ''),
    later ? scheduled : identifier, details, async (tx, input) => {
      const time = 'scheduledAt' in input ? date.parse(input.scheduledAt) : undefined;
      return dispatchDraft(tx, input.smsId, 'sms', time);
    }, async (tx, input) => {
      const time = 'scheduledAt' in input ? date.parse(input.scheduledAt) : undefined;
      const { row, contact } = await pendingDraft(tx, input.smsId, 'sms', time);
      const recipient = [contact.firstName, contact.lastName, row.phone].filter(Boolean).join(' ');
      const timing = time ? 'scheduled for ' + time : 'delivered now';
      return reviewRecord({ id: row.id, name: recipient, updatedAt: row.updatedAt }, title,
        'Local simulation only · ' + segments(row.body).segments + ' segment(s) · ' + timing + '\n' + row.body,
        title, 'Simulated SMS ' + timing + ' for ' + recipient + '.', [contact.id, contact.updatedAt.toISOString(), row.threadId]);
    });
}
export const smsModule: BusinessModule = {
  id: 'M12', key: 'sms', name: 'SMS', description: 'Local simulated texts, drafts, segmentation, schedules, delivery and opt-outs. No carrier connection.',
  actions: [
    action(1, 'draft', 'Draft SMS', 'Prepare a text with body or templateId and values for a contact with a phone. Return the draft ID for separate simulated sending or scheduling.',
      z.union([compose, personalization.extend({ contactId: name })]), details, async (tx, data) => {
        const message = 'templateId' in data ? await renderTemplate(tx, data, 'sms') : data;
        const contact = await getContact(tx, data.contactId, true);
        check(!!contact.phone && contact.smsAllowed, 'An active phone and SMS permission are required');
        const inbox = await thread(tx, contact.id, 'sms');
        return wire(await tx.crmEntry.create({ data: { threadId: inbox.id, direction: 'outbound', body: message.body,
          templateVersionId: 'templateVersionId' in message ? message.templateVersionId : null, phone: contact.phone, status: 'draft' }, include }));
      }),
    action(2, 'preview', 'Preview SMS segmentation', 'Calculate GSM-7 septets or UTF-16 units and segment count for message text.',
      z.strictObject({ body }), encoding, async (_, data) => segments(data.body)),
    dispatch(3, false), dispatch(4, true),
    action(5, 'cancel', 'Cancel scheduled SMS', 'Cancel a pending scheduled text before simulated delivery.',
      identifier, details, async (tx, { smsId }) => {
        const row = await get(tx, smsId);
        check(row.status === 'scheduled', 'Only scheduled messages can be cancelled');
        return wire(await tx.crmEntry.update({ where: { id: smsId, status: 'scheduled' }, data: { status: 'cancelled' }, include }));
      }),
    action(6, 'get', 'Get SMS details', 'Read an SMS by ID including body, simulated status, phone and timestamps.', identifier,
      details, async (tx, data) => wire(await get(tx, data.smsId))),
    action(7, 'search', 'Search SMS messages', 'Find drafts, scheduled texts, simulated deliveries or inbound messages by text, contact ID, conversation ID or phone.',
      z.strictObject({ ...page, query: name.optional(), contactId: name.optional(), conversationId: name.optional(),
        status: z.enum(['draft', 'scheduled', 'delivered', 'blocked', 'received', 'cancelled']).optional(),
        direction: z.enum(['inbound', 'outbound']).optional() }),
      z.object({ messages: z.array(details), total: z.int() }), async (tx, { offset, limit, query, contactId, conversationId, status, direction }) => {
        const where = { status, direction: direction ?? { not: 'internal' }, threadId: conversationId, thread: { channel: 'sms', contactId },
          OR: query ? [{ body: { contains: query } }, { phone: { contains: query } }] : undefined };
        const rows = await tx.crmEntry.findMany({ where, include, take: limit, skip: offset, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] });
        return { messages: rows.map(wire), total: await tx.crmEntry.count({ where }) };
      }),
    action(8, 'status', 'Get SMS delivery status', 'Check simulated SMS delivery state, scheduled time and last update.', identifier,
      details.pick({ id: true, status: true, scheduledAt: true, updatedAt: true, simulated: true }), async (tx, data) => wire(await get(tx, data.smsId))),
    action(9, 'receive', 'Receive simulated inbound SMS', 'Simulate an incoming customer text. Opens or reopens a CRM conversation. STOP also opts out.',
      compose, details, async (tx, { contactId, body }) => {
        const contact = await getContact(tx, contactId, true);
        check(!!contact.phone, 'A contact phone is required');
        const row = await thread(tx, contactId, 'sms');
        await tx.crmThread.update({ where: { id: row.id }, data: { unread: true, unanswered: true, closedAt: null } });
        if (/^(stop|stopall|unsubscribe|cancel|end|quit)$/i.test(body.trim())) await optOut(tx, contactId);
        const saved = await await tx.crmEntry.create({ data: { threadId: row.id, direction: 'inbound', body, phone: contact.phone, status: 'received' }, include });
        await emitEvent(tx, 'sms.received', saved.id, contactId, { body });
        return wire(saved);
      }),
    action(10, 'opt_out', 'Record SMS opt-out', 'Disable SMS permission and cancel pending scheduled texts for this contact.',
      z.strictObject({ contactId: name }), z.object({ contactId: name, smsAllowed: z.literal(false) }),
      (tx, input) => optOut(tx, input.contactId)),
  ],
};
