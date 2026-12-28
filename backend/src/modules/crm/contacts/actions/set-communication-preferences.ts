import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { contactSchema, id } from '../contact.schema.ts';
import { updateContact, withContactTransaction } from '../contact.service.ts';

export const setCommunicationPreferences = defineAction({
  id: 'M01.A08', key: 'contacts.set_communication_preferences', name: 'Set communication preferences', description: 'Set whether a contact accepts email, SMS or phone communications.', risk: 'write',
  input: z.strictObject({ contactId: id, emailAllowed: z.boolean().optional(), smsAllowed: z.boolean().optional(), phoneAllowed: z.boolean().optional() }), output: contactSchema,
  async handler({ contactId, ...preferences }, { db }) {
    if (!Object.keys(preferences).length) throw new ActionError('INVALID_INPUT', 'At least one communication preference is required');
    return withContactTransaction(db, (tx) => updateContact(tx, contactId, preferences, 'preferences_updated'));
  },
});
