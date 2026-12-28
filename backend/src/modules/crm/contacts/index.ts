import type { BusinessModule } from '../../../registry/action-registry.ts';
import { createContact } from './actions/create-contact.ts';
import { getContactDetails } from './actions/get-contact.ts';
import { searchContacts } from './actions/search-contacts.ts';
import { updateContactDetails } from './actions/update-contact.ts';
import { archiveContact } from './actions/archive-contact.ts';
import { mergeContacts } from './actions/merge-contacts.ts';
import { assignContactOwner } from './actions/assign-contact-owner.ts';
import { setCommunicationPreferences } from './actions/set-communication-preferences.ts';
import { addContactRelationship } from './actions/add-contact-relationship.ts';
import { viewContactActivity } from './actions/view-contact-activity.ts';

export const contactsModule: BusinessModule = {
  id: 'M01', key: 'contacts', name: 'Contacts', description: 'Manage people and their CRM profiles.',
  actions: [createContact, getContactDetails, searchContacts, updateContactDetails, archiveContact, mergeContacts, assignContactOwner, setCommunicationPreferences, addContactRelationship, viewContactActivity],
};
