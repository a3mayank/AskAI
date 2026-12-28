import { z } from 'zod';
import { ActionError, defineAction } from '../../../../registry/action.ts';
import type { Prisma } from '../../../../database/generated/client.ts';
import { companyId, companyInclude, companySchema, fields, id, page, serializeCompany } from '../company.schema.ts';
import { changeCompany, getCompany, resolveManager } from '../company.service.ts';

export const createCompany = defineAction({
  id: 'M02.A01', key: 'companies.create', name: 'Create company', risk: 'write',
  description: 'Create a business account by name. Manager is unassigned by default. Use the returned company ID to link contacts.',
  input: z.strictObject(fields), output: companySchema,
  async handler(input, { db }) {
    return serializeCompany(await db.company.create({ data: input, include: companyInclude }));
  },
});

export const getCompanyDetails = defineAction({
  id: 'M02.A02', key: 'companies.get', name: 'Get company details', risk: 'read',
  description: 'Get a company by ID, its assigned account manager, linked contact count, archive and merge status.',
  input: companyId, output: companySchema,
  async handler({ companyId }, { db }) { return serializeCompany(await getCompany(db, companyId, false)); },
});

export const searchCompanies = defineAction({
  id: 'M02.A03', key: 'companies.search', name: 'Search companies', risk: 'read',
  description: 'Find companies by name, domain, email, industry, phone, linked contact ID or account manager. Resolve a business account ID and see who manages it.',
  input: z.strictObject({ ...page, query: z.string().trim().optional(), managerId: id.optional(), contactId: id.optional() }),
  output: z.object({ companies: z.array(companySchema), total: z.number().int(), offset: z.number().int() }),
  async handler({ query, includeArchived, managerId, contactId, limit, offset }, { db }) {
    const where: Prisma.CompanyWhereInput = {
      archivedAt: includeArchived ? undefined : null, managerId,
      contacts: contactId ? { some: { contactId } } : undefined,
      AND: (query ?? '').split(/\s+/).filter(Boolean).map((term) => ({
        OR: [{ name: { contains: term } }, { domain: { contains: term } }, { industry: { contains: term } },
          { email: { contains: term } }, { phone: { contains: term } }, { manager: { name: { contains: term } } },
          { manager: { email: { contains: term } } }],
      })),
    };
    const [records, total] = await db.$transaction([
      db.company.findMany({ where, include: companyInclude, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: limit, skip: offset }),
      db.company.count({ where }),
    ]);
    return { companies: records.map(serializeCompany), total, offset };
  },
});

export const updateCompany = defineAction({
  id: 'M02.A04', key: 'companies.update', name: 'Update company details', risk: 'write',
  description: 'Edit company name, domain, phone, email or industry. Use null to clear an optional field.',
  input: z.strictObject({ companyId: id, ...z.strictObject(fields).partial().shape }), output: companySchema,
  async handler({ companyId, ...data }, { db }) {
    if (!Object.keys(data).length) throw new ActionError('INVALID_INPUT', 'Provide at least one field to update');
    return db.$transaction((tx) => changeCompany(tx, companyId, data));
  },
});

export const assignManager = defineAction({
  id: 'M02.A08', key: 'companies.assign_manager', name: 'Assign account manager', risk: 'write',
  description: 'Assign the active user who manages the company account. Supply an exact full name, email or user ID.',
  input: z.strictObject({ companyId: id, manager: id.describe('Exact active user ID, full name or email address') }),
  output: companySchema,
  async handler({ companyId, manager }, { db }) {
    return db.$transaction(async (tx) => changeCompany(tx, companyId, { managerId: await resolveManager(tx, manager) }));
  },
});
