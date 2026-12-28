import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { contactSchema, id } from '../contact.schema.ts';
import { updateContact, withContactTransaction } from '../contact.service.ts';

export const assignContactOwner = defineAction({
  id: 'M01.A07', key: 'contacts.assign_owner', name: 'Assign contact owner', description: 'Assign a contact to an active platform user by user ID.', risk: 'write',
  input: z.strictObject({ contactId: id, ownerId: id }), output: contactSchema,
  async handler(input, { db }) {
    return withContactTransaction(db, async (tx) => {
      const owner = await tx.user.findUnique({ where: { id: input.ownerId } });
      if (!owner?.active) throw new ActionError('INVALID_OWNER', 'Owner must be an active user');
      return updateContact(tx, input.contactId, { ownerId: owner.id }, 'owner_assigned');
    });
  },
});
