import type { BusinessModule } from '../../../registry/action-registry.ts';
import { createCompany, getCompanyDetails, searchCompanies, updateCompany, assignManager } from './actions/company-records.ts';
import { archiveCompany, mergeCompanies } from './actions/company-lifecycle.ts';
import { linkContact, unlinkContact, listCompanyContacts } from './actions/company-contacts.ts';

export const companiesModule: BusinessModule = {
  id: 'M02', key: 'companies', name: 'Companies', description: 'Manage business accounts, account managers and linked CRM contacts.',
  actions: [createCompany, getCompanyDetails, searchCompanies, updateCompany, archiveCompany, linkContact, unlinkContact, assignManager, mergeCompanies, listCompanyContacts],
};
