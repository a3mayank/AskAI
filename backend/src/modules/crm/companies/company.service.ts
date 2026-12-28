import type { Prisma, PrismaClient } from '../../../database/generated/client.ts';
import { ActionError } from '../../../registry/action.ts';
import { companyInclude, serializeCompany } from './company.schema.ts';

export async function getCompany(tx: Prisma.TransactionClient, companyId: string, activeOnly = true) {
  const company = await tx.company.findUnique({ where: { id: companyId }, include: companyInclude });
  if (!company) throw new ActionError('RECORD_NOT_FOUND', 'Company was not found');
  if (activeOnly && company.archivedAt) throw new ActionError('COMPANY_ARCHIVED', 'This company has been archived');
  return company;
}

export function companyTransaction<T>(db: PrismaClient | Prisma.TransactionClient, handler: (tx: Prisma.TransactionClient) => Promise<T>) {
  return '$transaction' in db ? db.$transaction(handler) : handler(db);
}

export async function changeCompany(tx: Prisma.TransactionClient, companyId: string, data: Prisma.CompanyUncheckedUpdateInput) {
  await getCompany(tx, companyId);
  return serializeCompany(await tx.company.update({ where: { id: companyId }, data, include: companyInclude }));
}

export async function resolveManager(tx: Prisma.TransactionClient, identifier: string) {
  const matches = await tx.user.findMany({ where: { active: true, OR: [
    { id: identifier }, { email: identifier.toLowerCase() }, { name: identifier },
  ] }, take: 2 });
  if (matches.length > 1) throw new ActionError('AMBIGUOUS_MANAGER', 'Multiple active users match. Provide a unique manager email or ID.');
  if (!matches[0]) throw new ActionError('INVALID_MANAGER', 'No active manager matches this ID, name or email. Ask for a valid user.');
  return matches[0].id;
}
