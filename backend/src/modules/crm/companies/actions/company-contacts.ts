import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import { contactSchema, id, serializeContact } from '../../contacts/contact.schema.ts';
import { getContact, recordActivity } from '../../contacts/contact.service.ts';
import { membership, page } from '../company.schema.ts';
import { companyTransaction, getCompany } from '../company.service.ts';
import { unlinkPreview } from '../preview.ts';

export const linkContact = defineAction({
  id: 'M02.A06', key: 'companies.link_contact', name: 'Link contact to company', risk: 'write',
  description: 'Associate an existing active contact with an active company by their IDs. Repeating a link keeps one membership.',
  input: membership, output: membership.extend({ linked: z.boolean(), alreadyLinked: z.boolean() }),
  async handler(input, { db }) {
    return db.$transaction(async (tx) => {
      const company = await getCompany(tx, input.companyId);
      await getContact(tx, input.contactId, true);
      const existing = await tx.companyContact.findUnique({ where: { companyId_contactId: input } });
      if (!existing) {
        await tx.companyContact.create({ data: input });
        await recordActivity(tx, input.contactId, 'company_linked', { companyId: company.id, companyName: company.name });
      }
      return { ...input, linked: true, alreadyLinked: Boolean(existing) };
    });
  },
});

export const unlinkContact = defineAction({
  id: 'M02.A07', key: 'companies.unlink_contact', name: 'Unlink contact from company', risk: 'confirmation_required',
  description: 'Remove one company and contact association while keeping both records. Requires review.',
  input: membership, output: membership.extend({ linked: z.literal(false) }),
  preview: unlinkPreview,
  async handler(input, { db, transaction }) {
    return companyTransaction(transaction ?? db, async (tx) => {
      const company = await getCompany(tx, input.companyId);
      if (!(await tx.companyContact.deleteMany({ where: input })).count) throw new ActionError('RECORD_NOT_FOUND', 'No such membership');
      await recordActivity(tx, input.contactId, 'company_unlinked', { companyId: company.id, companyName: company.name });
      return { ...input, linked: false as const };
    });
  },
});

export const listCompanyContacts = defineAction({
  id: 'M02.A10', key: 'companies.list_contacts', name: 'List company contacts', risk: 'read',
  description: 'Show everyone linked to a company by company ID, with contact details, pagination and optional archived contacts.',
  input: z.strictObject({ companyId: id, ...page }),
  output: z.object({ companyId: id, contacts: z.array(contactSchema), total: z.number().int(), offset: z.number().int() }),
  async handler({ companyId, limit, offset, includeArchived }, { db }) {
    return db.$transaction(async (tx) => {
      await getCompany(tx, companyId, false);
      const where = { companies: { some: { companyId } }, archivedAt: includeArchived ? undefined : null };
      const rows = await tx.contact.findMany({ where, orderBy: [{ firstName: 'asc' }, { id: 'asc' }], take: limit, skip: offset });
      return { companyId, contacts: rows.map(serializeContact), total: await tx.contact.count({ where }), offset };
    });
  },
});
