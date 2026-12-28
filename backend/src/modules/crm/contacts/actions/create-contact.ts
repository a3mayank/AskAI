import { z } from 'zod';
import { defineAction } from '../../../../registry/action.ts';
import { contactFields, contactSchema, serializeContact } from '../contact.schema.ts';
import { recordActivity, withContactTransaction } from '../contact.service.ts';

export const createContact = defineAction({
  id: 'M01.A01', key: 'contacts.create', name: 'Create contact', description: 'Create a CRM contact with name, email and phone.', risk: 'write',
  input: z.strictObject(contactFields), output: contactSchema,
  async handler(input, { db }) {
    return withContactTransaction(db, async (tx) => {
      const contact = await tx.contact.create({ data: input });
      await recordActivity(tx, contact.id, 'created', input);
      return serializeContact(contact);
    });
  },
});
