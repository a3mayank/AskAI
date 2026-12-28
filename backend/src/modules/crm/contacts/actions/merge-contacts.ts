import { moveLinks } from '../../record-links.ts';
import { previewContact } from '../preview.ts';
import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { contactSchema, id, serializeContact } from '../contact.schema.ts';
import { cancelPendingEmails, cancelPendingTexts, getContact, recordActivity, withContactTransaction } from '../contact.service.ts';

export const mergeContacts = defineAction({
  id: 'M01.A06', key: 'contacts.merge', name: 'Merge duplicate contacts', description: 'Merge a source contact into a retained target contact, preserving relationships and history and archiving the source.', risk: 'confirmation_required',
  input: z.strictObject({ sourceContactId: id, targetContactId: id }), output: z.object({ contact: contactSchema, archivedContactId: id }),
  preview: (tx, input) => previewContact(tx, 'contacts.merge', input),
  async handler({ sourceContactId, targetContactId }, { db, transaction }) {
    if (sourceContactId === targetContactId) throw new ActionError('INVALID_INPUT', 'Choose two different contacts');
    return withContactTransaction(transaction ?? db, async (tx) => {
      const source = await getContact(tx, sourceContactId, true);
      const target = await getContact(tx, targetContactId, true);
      const relationships = await tx.contactRelationship.findMany({ where: { OR: [{ contactId: source.id }, { relatedContactId: source.id }] } });
      for (const relationship of relationships) {
        const contactId = relationship.contactId === source.id ? target.id : relationship.contactId;
        const relatedContactId = relationship.relatedContactId === source.id ? target.id : relationship.relatedContactId;
        if (contactId !== relatedContactId) {
          const key = { contactId, relatedContactId, type: relationship.type };
          await tx.contactRelationship.upsert({ where: { contactId_relatedContactId_type: key }, create: key, update: {} });
        }
        await tx.contactRelationship.delete({ where: { id: relationship.id } });
      }
      const memberships = await tx.companyContact.findMany({ where: { contactId: source.id } });
      for (const { companyId, createdAt } of memberships) {
        const key = { companyId, contactId: target.id };
        await tx.companyContact.upsert({ where: { companyId_contactId: key }, create: { ...key, createdAt }, update: {} });
      }
      await tx.companyContact.deleteMany({ where: { contactId: source.id } });
      await cancelPendingEmails(tx, source.id);
      if (!source.emailAllowed || !target.emailAllowed) await cancelPendingEmails(tx, target.id);
      await cancelPendingTexts(tx, source.id);
      if (!source.smsAllowed || !target.smsAllowed) await cancelPendingTexts(tx, target.id);
      await moveLinks(tx, 'contact', source.id, target.id);
      await tx.contact.updateMany({ where: { mergedIntoId: source.id }, data: { mergedIntoId: target.id } });
      await tx.contact.update({ where: { id: source.id }, data: { archivedAt: new Date(), mergedIntoId: target.id, ...(target.email === null ? { email: null } : {}) } });
      const merged = await tx.contact.update({ where: { id: target.id }, data: {
        lastName: target.lastName ?? source.lastName, email: target.email ?? source.email, phone: target.phone ?? source.phone,
        ownerId: target.ownerId ?? source.ownerId,
        emailAllowed: target.emailAllowed && source.emailAllowed, smsAllowed: target.smsAllowed && source.smsAllowed, phoneAllowed: target.phoneAllowed && source.phoneAllowed,
      } });
      await recordActivity(tx, source.id, 'merged_into', { targetContactId: target.id, originalEmail: source.email });
      await recordActivity(tx, target.id, 'merged_contact', { sourceContactId: source.id });
      return { contact: serializeContact(merged), archivedContactId: source.id };
    });
  },
});
