import type { Prisma, PrismaClient } from '../../../database/generated/client.ts';
import { ActionError } from '../../../registry/action.ts';
import { serializeContact } from './contact.schema.ts';

export async function getContact(db: Prisma.TransactionClient, id: string, activeOnly = false) {
  const contact = await db.contact.findUnique({ where: { id } });
  if (!contact) throw new ActionError('RECORD_NOT_FOUND', `Contact ${id} was not found`);
  if (activeOnly && contact.archivedAt) throw new ActionError('CONTACT_ARCHIVED', `Contact ${id} is archived`);
  return contact;
}

export async function recordActivity(db: Prisma.TransactionClient, contactId: string, action: string, details: unknown) {
  await db.contactActivity.create({ data: { contactId, action, details: JSON.stringify(details) } });
}

export async function withContactTransaction<T>(db: PrismaClient | Prisma.TransactionClient, handler: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  try {
    return await ('$transaction' in db ? db.$transaction(handler) : handler(db));
  } catch (error) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
      throw new ActionError('DUPLICATE_RECORD', 'The email or relationship already exists');
    }
    throw error;
  }
}

export async function updateContact(db: Prisma.TransactionClient, id: string, data: Prisma.ContactUncheckedUpdateInput, action: string) {
  const previous = await getContact(db, id, true);
  if (data.smsAllowed === false || data.archivedAt || (data.phone !== undefined && data.phone !== previous.phone)) {
    await cancelPendingTexts(db, id);
  }
  if (data.emailAllowed === false || data.archivedAt || (data.email !== undefined && data.email !== previous.email)) {
    await cancelPendingEmails(db, id);
  }
  const updated = await db.contact.update({ where: { id }, data });
  await recordActivity(db, id, action, data);
  return serializeContact(updated);
}

export async function cancelPendingTexts(tx: Prisma.TransactionClient, contactId: string) {
  await tx.crmEntry.updateMany({ where: { thread: { contactId, channel: 'sms' }, status: 'scheduled' }, data: { status: 'cancelled' } });
}

export async function cancelPendingEmails(tx: Prisma.TransactionClient, contactId: string) {
  await tx.crmEntry.updateMany({ where: { thread: { contactId, channel: 'email' }, status: 'scheduled' }, data: { status: 'cancelled' } });
}
