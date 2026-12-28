import { action, request } from './actions.ts';
import type { ContactActivity, ContactDetails, ContactSearchResult } from '../types/contacts.ts';

export function searchContacts(query: string, includeArchived: boolean, offset: number, limit: number, signal?: AbortSignal) {
  return action<ContactSearchResult>('contacts.search', { query, includeArchived, offset, limit }, signal);
}
export async function getContactDetails(id: string, signal?: AbortSignal) {
  return request<ContactDetails>(await fetch(`/api/contacts/${encodeURIComponent(id)}`, { signal }));
}
export function getContactActivities(id: string, signal?: AbortSignal) {
  return action<{ activities: ContactActivity[]; total: number }>('contacts.view_activity_timeline', { contactId: id, limit: 50 }, signal);
}
