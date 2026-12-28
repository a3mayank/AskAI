import { previewContact } from '../preview.ts';
import { defineAction } from '../../../../registry/action.ts';
import { contactId, contactSchema } from '../contact.schema.ts';
import { updateContact, withContactTransaction } from '../contact.service.ts';

export const archiveContact = defineAction({
  id: 'M01.A05', key: 'contacts.archive', name: 'Archive contact', description: 'Archive a contact and exclude it from active contact searches.', risk: 'confirmation_required',
  input: contactId, output: contactSchema,
  preview: (tx, input) => previewContact(tx, 'contacts.archive', input),
  async handler(input, { db, transaction }) { return withContactTransaction(transaction ?? db, (tx) => updateContact(tx, input.contactId, { archivedAt: new Date() }, 'archived')); },
});
