export interface Contact {
  id: string;
  firstName: string;
  lastName: string | null;
  email: string | null;
  phone: string | null;
  ownerId: string | null;
  emailAllowed: boolean;
  smsAllowed: boolean;
  phoneAllowed: boolean;
  archivedAt: string | null;
  mergedIntoId: string | null;
  createdAt: string;
  updatedAt: string;
}
export interface ContactSearchResult { contacts: Contact[]; total: number; offset: number }
export interface ContactActivity { id: string; contactId: string; action: string; details: string; createdAt: string }
export interface ContactReference { id: string; firstName: string; lastName: string | null }
export interface ContactDetails extends Contact {
  companies: { id: string; name: string; archivedAt: string | null }[];
  owner: { id: string; name: string; active: boolean } | null;
  relationships: { id: string; type: string; direction: 'incoming' | 'outgoing'; contact: ContactReference & { archivedAt: string | null } }[];
  mergedFrom: ContactReference[];
}
