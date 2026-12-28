import { linkSnapshot } from '../record-links.ts';
import type { Prisma } from '../../../database/generated/client.ts';
import { ActionError } from '../../../registry/action.ts';
import { getContact } from './contact.service.ts';

export async function previewContact(tx: Prisma.TransactionClient, key: string, input: unknown) {
  const args = input as Record<string, string>;
  const archive = key === 'contacts.archive';
  if (!archive && key !== 'contacts.merge') throw new ActionError('INVALID_INPUT', 'This action has no confirmation preview');
  if (!archive && args.sourceContactId === args.targetContactId) throw new ActionError('INVALID_INPUT', 'Choose two different contacts');
  const ids = archive ? [args.contactId] : [args.sourceContactId, args.targetContactId];
  const records = [];
  for (const [index, id] of ids.entries()) {
    const contact = await getContact(tx, id!, true);
    records.push({
      label: archive ? 'Archive' : index === 0 ? 'Archive source' : 'Keep target',
      id: contact.id, name: [contact.firstName, contact.lastName].filter(Boolean).join(' '),
      email: contact.email, phone: contact.phone, ownerId: contact.ownerId,
      emailAllowed: contact.emailAllowed, smsAllowed: contact.smsAllowed, phoneAllowed: contact.phoneAllowed,
      updatedAt: contact.updatedAt.toISOString(),
    });
  }
  const relationshipIds = archive ? [] : (await tx.contactRelationship.findMany({
    where: { OR: [{ contactId: ids[0] }, { relatedContactId: ids[0] }] },
    select: { id: true }, orderBy: { id: 'asc' },
  })).map((row) => row.id);
  return {
    title: archive ? 'Archive contact' : 'Merge contacts',
    description: archive ? 'This contact will be hidden from active searches. Its history will be kept.'
      : 'The source will be archived. The target keeps its existing fields and fills missing last name, email, phone and owner from the source. Notes, tags, company links, relationships and history move to the target. Either record’s communication opt-outs apply.',
    records, relationshipIds, ...(!archive ? await linkSnapshot(tx, 'contact', args.sourceContactId!) : {}),
    ...(!archive ? { companyIds: (await tx.companyContact.findMany({ where: { contactId: ids[0] }, orderBy: { companyId: 'asc' }, select: { companyId: true } })).map((item) => item.companyId) } : {}),
  };
}

