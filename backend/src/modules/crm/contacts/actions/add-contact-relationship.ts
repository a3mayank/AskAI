import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { id } from '../contact.schema.ts';
import { getContact, recordActivity, withContactTransaction } from '../contact.service.ts';

export const addContactRelationship = defineAction({
  id: 'M01.A09', key: 'contacts.add_relationship', name: 'Add contact relationship', description: 'Link two contacts with a relationship type such as colleague, spouse or referral.', risk: 'write',
  input: z.strictObject({ contactId: id, relatedContactId: id, type: z.string().trim().min(1).max(100).toLowerCase() }),
  output: z.object({ id, contactId: id, relatedContactId: id, type: z.string(), createdAt: z.iso.datetime() }),
  async handler(input, { db }) {
    if (input.contactId === input.relatedContactId) throw new ActionError('INVALID_INPUT', 'A contact cannot be related to itself');
    return withContactTransaction(db, async (tx) => {
      await getContact(tx, input.contactId, true);
      await getContact(tx, input.relatedContactId, true);
      const relationship = await tx.contactRelationship.create({ data: input });
      await recordActivity(tx, input.contactId, 'relationship_added', input);
      await recordActivity(tx, input.relatedContactId, 'relationship_added', input);
      return { ...relationship, createdAt: relationship.createdAt.toISOString() };
    });
  },
});
