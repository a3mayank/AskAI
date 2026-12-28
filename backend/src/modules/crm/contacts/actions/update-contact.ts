import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { contactFields, contactSchema, id } from '../contact.schema.ts';
import { updateContact, withContactTransaction } from '../contact.service.ts';

export const updateContactDetails = defineAction({
  id: 'M01.A04', key: 'contacts.update', name: 'Update contact details', description: 'Change a contact name, email or phone.', risk: 'write',
  input: z.strictObject({ contactId: id, ...z.strictObject(contactFields).partial().shape }), output: contactSchema,
  async handler({ contactId, ...changes }, { db }) {
    if (!Object.keys(changes).length) throw new ActionError('INVALID_INPUT', 'At least one contact field is required');
    return withContactTransaction(db, (tx) => updateContact(tx, contactId, changes, 'updated'));
  },
});
