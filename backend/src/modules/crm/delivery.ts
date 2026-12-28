import type { PrismaClient } from '../../database/generated/client.ts';
import { check, requireRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';

export type Channel = 'email' | 'sms';
export const include = { thread: { select: { contactId: true } } };
export async function getMessage(tx: Tx, id: string, channel: Channel) {
  return requireRecord(await tx.crmEntry.findFirst({ where: { id, direction: { not: 'internal' }, thread: { channel } }, include }), 'Message not found for this channel');
}
export function wire(row: Awaited<ReturnType<typeof getMessage>>) { return { ...row, simulated: true }; }
export async function thread(tx: Tx, contactId: string, channel: Channel) {
  return tx.crmThread.upsert({ where: { contactId_channel: { contactId, channel } }, create: { contactId, channel }, update: {} });
}
function permitted(row: Awaited<ReturnType<typeof getMessage>>, contact: Awaited<ReturnType<typeof getContact>>, channel: Channel) {
  if (contact.archivedAt) return false;
  return channel === 'email' ? contact.emailAllowed && !!contact.email && row.email === contact.email
    : contact.smsAllowed && !!contact.phone && row.phone === contact.phone;
}
export async function pendingDraft(tx: Tx, id: string, channel: Channel, scheduledAt?: string) {
  const row = await getMessage(tx, id, channel);
  check(row.status === 'draft' && row.direction === 'outbound', 'Select an unsent draft');
  const contact = await getContact(tx, row.thread.contactId, true);
  check(permitted(row, contact, channel), 'Destination or permission changed. Check contact preferences and create a fresh draft.');
  if (scheduledAt) check(Date.parse(scheduledAt) > Date.now(), 'Select a future time with a timezone');
  return { row, contact };
}
async function deliver(tx: Tx, id: string, channel: Channel, now: Date) {
  const row = await getMessage(tx, id, channel);
  if (row.status === 'scheduled') check(!!row.scheduledAt && row.scheduledAt <= now, 'Message is not due');
  else check(row.status === 'draft', 'Choose a pending draft');
  const contact = await getContact(tx, row.thread.contactId);
  const allowed = permitted(row, contact, channel);
  const result = await tx.crmEntry.update({ where: { id, status: row.status },
    data: { status: allowed ? 'delivered' : 'blocked', occurredAt: now }, include });
  if (allowed) await tx.crmThread.update({ where: { id: row.threadId }, data: { unanswered: false, closedAt: null, updatedAt: now } });
  return wire(result);
}
export async function dispatchDraft(tx: Tx, id: string, channel: Channel, time?: string) {
  await pendingDraft(tx, id, channel, time);
  if (!time) return deliver(tx, id, channel, new Date());
  return wire(await tx.crmEntry.update({ where: { id, status: 'draft' }, data: { scheduledAt: new Date(time), status: 'scheduled' }, include }));
}
export async function processDueMessages(db: PrismaClient, channel: Channel, now = new Date()) {
  const where = { status: 'scheduled', scheduledAt: { lte: now }, direction: 'outbound', thread: { channel } };
  const due = await db.crmEntry.findMany({ where, take: 100, orderBy: { scheduledAt: 'asc' }, select: { id: true } });
  for (const { id } of due) {
    await db.$transaction(async tx => {
      if (await tx.crmEntry.findFirst({ where: { ...where, id } })) await deliver(tx, id, channel, now);
    });
  }
}
