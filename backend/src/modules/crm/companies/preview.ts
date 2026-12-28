import { linkSnapshot } from '../record-links.ts';
import type { Prisma } from '../../../database/generated/client.ts';
import { ActionError } from '../../../registry/action.ts';
import { getContact } from '../contacts/contact.service.ts';
import { getCompany } from './company.service.ts';

export async function companyPreview(tx: Prisma.TransactionClient, sourceId: string, targetId?: string) {
  if (sourceId === targetId) throw new ActionError('INVALID_INPUT', 'Choose two different companies');
  const source = await getCompany(tx, sourceId);
  const target = targetId ? await getCompany(tx, targetId) : undefined;
  const companies = target ? [source, target] : [source];
  const links = await tx.companyContact.findMany({
    where: { companyId: { in: companies.map((company) => company.id) } },
    orderBy: [{ companyId: 'asc' }, { contactId: 'asc' }], select: { companyId: true, contactId: true, createdAt: true },
  });
  return {
    title: target ? 'Merge companies' : 'Archive company',
    confirmLabel: target ? 'Confirm merge' : 'Confirm archive',
    description: target
      ? 'The source will be archived. Its contacts, notes and tags move to the target without duplicates. The target keeps its name and existing fields, filling missing details and manager from the source.'
      : 'This account will be hidden from active company searches. Its contact links will be preserved and the people will stay in Contacts.',
    records: companies.map((company, index) => ({
      label: !target ? 'Archive' : index === 0 ? 'Archive source' : 'Keep target',
      id: company.id, name: company.name, email: company.email, phone: company.phone,
      domain: company.domain, industry: company.industry, manager: company.manager?.name ?? 'Unassigned',
      managerId: company.managerId, updatedAt: company.updatedAt.toISOString(), contactCount: company._count.contacts,
    })),
    relationshipIds: [],
    ...(target ? await linkSnapshot(tx, 'company', source.id) : {}),
    links: links.map((link) => ({ ...link, createdAt: link.createdAt.toISOString() })),
    outcome: target ? `Merged ${source.name} (${source.id}) into ${target.name} (${target.id}).` : `Archived ${source.name} (${source.id}). Its contact links were kept.`,
  };
}

export async function unlinkPreview(tx: Prisma.TransactionClient, { companyId, contactId }: { companyId: string; contactId: string }) {
  const company = await getCompany(tx, companyId);
  const contact = await getContact(tx, contactId);
  const link = await tx.companyContact.findUnique({ where: { companyId_contactId: { companyId, contactId } } });
  if (!link) throw new ActionError('RECORD_NOT_FOUND', 'This contact is not linked to this company');
  const name = [contact.firstName, contact.lastName].filter(Boolean).join(' ');
  return {
    title: 'Unlink contact', confirmLabel: 'Confirm unlink',
    description: 'Remove only this relationship. Both records will remain in the CRM.',
    records: [
      { label: 'Contact', id: contact.id, name, domain: null, email: contact.email, phone: contact.phone, updatedAt: contact.updatedAt.toISOString() },
      { label: 'Company', id: company.id, name: company.name, domain: company.domain, email: company.email, phone: company.phone, updatedAt: company.updatedAt.toISOString() },
    ],
    linkedAt: link.createdAt.toISOString(), relationshipIds: [],
    outcome: `Unlinked ${name} (${contact.id}) from ${company.name} (${company.id}).`,
  };
}
