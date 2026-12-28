import { moveLinks } from '../../record-links.ts';
import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { recordActivity } from '../../contacts/contact.service.ts';
import { companyId, companySchema, id, mergeInput } from '../company.schema.ts';
import { changeCompany, companyTransaction, getCompany } from '../company.service.ts';
import { companyPreview } from '../preview.ts';

export const archiveCompany = defineAction({
  id: 'M02.A05', key: 'companies.archive', name: 'Archive company', risk: 'confirmation_required',
  description: 'Hide a company from active searches and preserve its associated contacts and links.',
  input: companyId, output: companySchema,
  preview: (tx, input) => companyPreview(tx, input.companyId),
  async handler({ companyId }, { db, transaction }) {
    return companyTransaction(transaction ?? db, (tx) => changeCompany(tx, companyId, { archivedAt: new Date() }));
  },
});

export const mergeCompanies = defineAction({
  id: 'M02.A09', key: 'companies.merge', name: 'Merge duplicate companies', risk: 'confirmation_required',
  description: 'Merge a source company into a retained target, move linked contacts without duplicates, and archive the source.',
  input: mergeInput, output: z.object({ company: companySchema, archivedCompanyId: id }),
  preview: (tx, input) => companyPreview(tx, input.sourceCompanyId, input.targetCompanyId),
  async handler({ sourceCompanyId, targetCompanyId }, { db, transaction }) {
    if (sourceCompanyId === targetCompanyId) throw new ActionError('INVALID_INPUT', 'Choose two different companies');
    return companyTransaction(transaction ?? db, async (tx) => {
      const source = await getCompany(tx, sourceCompanyId);
      const target = await getCompany(tx, targetCompanyId);
      const links = await tx.companyContact.findMany({ where: { companyId: source.id } });
      for (const { contactId, createdAt } of links) {
        const key = { companyId: target.id, contactId };
        await tx.companyContact.upsert({ where: { companyId_contactId: key }, create: { ...key, createdAt }, update: {} });
        await recordActivity(tx, contactId, 'company_merged', { sourceCompanyId, targetCompanyId });
      }
      await tx.companyContact.deleteMany({ where: { companyId: source.id } });
      await moveLinks(tx, 'company', source.id, target.id);
      await tx.company.updateMany({ where: { mergedIntoId: source.id }, data: { mergedIntoId: target.id } });
      await tx.company.update({ where: { id: source.id }, data: { archivedAt: new Date(), mergedIntoId: target.id } });
      const company = await changeCompany(tx, target.id, {
        domain: target.domain ?? source.domain, industry: target.industry ?? source.industry,
        email: target.email ?? source.email, phone: target.phone ?? source.phone, managerId: target.managerId ?? source.managerId,
      });
      return { company, archivedCompanyId: source.id };
    });
  },
});
