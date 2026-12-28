import { action } from './actions.ts';
import type { Contact } from '../types/contacts.ts';

export interface Company {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  domain: string | null;
  industry: string | null;
  manager: { id: string; name: string; email: string; active: boolean } | null;
  contactCount: number;
  archivedAt: string | null;
  mergedIntoId: string | null;
  updatedAt: string;
  createdAt: string;
}

export const searchCompanies = (query: string, includeArchived: boolean, offset: number, limit: number, signal: AbortSignal) =>
  action<{ companies: Company[]; total: number }>('companies.search', { query, includeArchived, offset, limit }, signal);

export const getCompany = (companyId: string, signal: AbortSignal) =>
  action<Company>('companies.get', { companyId }, signal);

export const listCompanyContacts = (companyId: string, offset: number, limit: number, includeArchived: boolean, signal: AbortSignal) =>
  action<{ contacts: Contact[]; total: number }>('companies.list_contacts', { companyId, offset, limit, includeArchived }, signal);
