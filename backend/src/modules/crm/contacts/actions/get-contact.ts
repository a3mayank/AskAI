import { defineAction } from '../../../../registry/action.ts';
import { contactId, contactSchema, serializeContact } from '../contact.schema.ts';
import { getContact } from '../contact.service.ts';

export const getContactDetails = defineAction({
  id: 'M01.A02', key: 'contacts.get', name: 'Get contact details', description: 'Retrieve a contact profile by ID, including owner and communication preferences.', risk: 'read',
  input: contactId, output: contactSchema,
  async handler(input, { db }) { return serializeContact(await getContact(db, input.contactId)); },
});
