import { z } from 'zod';
import type { Prisma } from '../../../database/generated/client.ts';

export const id = z.string().trim().min(1);
export const companyId = z.strictObject({ companyId: id });
export const membership = z.strictObject({ companyId: id, contactId: id });
export const mergeInput = z.strictObject({ sourceCompanyId: id, targetCompanyId: id });
export const page = {
  limit: z.number().int().min(1).max(100).default(20),
  offset: z.number().int().min(0).default(0),
  includeArchived: z.boolean().default(false),
};
export const fields = {
  name: z.string().trim().min(1).max(200),
  domain: z.string().trim().toLowerCase().max(253).regex(/^([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/).nullable().optional(),
  industry: z.string().trim().min(1).max(100).nullable().optional(),
  email: z.string().trim().toLowerCase().pipe(z.email()).nullable().optional(),
  phone: z.string().trim().min(1).max(40).nullable().optional(),
};
export const companySchema = z.object({
  id, name: z.string(), domain: z.string().nullable(), industry: z.string().nullable(),
  email: z.string().nullable(), phone: z.string().nullable(), managerId: id.nullable(),
  manager: z.object({ id, name: z.string(), email: z.string(), active: z.boolean() }).nullable(),
  contactCount: z.number().int(), archivedAt: z.iso.datetime().nullable(), mergedIntoId: id.nullable(),
  createdAt: z.iso.datetime(), updatedAt: z.iso.datetime(),
});
export const companyInclude = {
  manager: { select: { id: true, name: true, email: true, active: true } },
  _count: { select: { contacts: { where: { contact: { archivedAt: null } } } } },
} satisfies Prisma.CompanyInclude;

export function serializeCompany({ _count, ...record }: Prisma.CompanyGetPayload<{ include: typeof companyInclude }>) {
  return { ...record, contactCount: _count.contacts, archivedAt: record.archivedAt?.toISOString() ?? null,
    createdAt: record.createdAt.toISOString(), updatedAt: record.updatedAt.toISOString() };
}
