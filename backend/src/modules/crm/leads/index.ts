import { z } from 'zod';
import { ActionError, defineAction } from '../../../registry/action.ts';
import type { BusinessModule } from '../../../registry/action-registry.ts';
import type { Prisma } from '../../../database/generated/client.ts';
import { resolveManager, companyTransaction, getCompany } from '../companies/company.service.ts';

const value = z.string().trim().min(1).max(200);
const fields = {
  name: value, email: z.email().nullable().optional(), phone: value.nullable().optional(),
  notes: z.string().max(5000).nullable().optional(),
  contactId: value.nullable().optional(), companyId: value.nullable().optional(),
};
const identifier = z.strictObject({ leadId: value });
const status = z.enum(['new', 'disqualified', 'converted']);
const score = z.number().int().min(0).max(100);
const answers = z.record(value, z.union([z.string(), z.number(), z.boolean()]));
const include = {
  owner: { select: { name: true, email: true } },
  opportunity: { select: { id: true, name: true } },
};
const lead = z.object({
  ...fields, id: value, source: value.nullable(), ownerId: value.nullable(),
  owner: z.object({ name: value, email: z.string() }).nullable(),
  status, score, answers, reason: z.string().nullable(),
  opportunity: z.object({ id: value, name: value }).nullable(),
  createdAt: z.string(), updatedAt: z.string(),
});

type Tx = Prisma.TransactionClient;
async function find(tx: Tx, id: string) {
  const row = await tx.lead.findUnique({ where: { id }, include });
  if (!row) throw new ActionError('RECORD_NOT_FOUND', 'Lead was not found');
  return row;
}
function serialize(row: Awaited<ReturnType<typeof find>>) {
  return { ...row, status: status.parse(row.status), answers: answers.parse(row.answers), createdAt: row.createdAt.toISOString(), updatedAt: row.updatedAt.toISOString() };
}
async function validateLinks(tx: Tx, data: { contactId?: string | null; companyId?: string | null }) {
  if (data.companyId) await getCompany(tx, data.companyId);
  if (data.contactId && !await tx.contact.findFirst({ where: { id: data.contactId, archivedAt: null } })) {
    throw new ActionError('INVALID_CONTACT', 'Choose an existing active contact');
  }
}
async function change(tx: Tx, id: string, data: Prisma.LeadUncheckedUpdateInput) {
  const result = await tx.lead.updateMany({ where: { id, status: 'new' }, data });
  if (!result.count) {
    await find(tx, id);
    throw new ActionError('LEAD_CLOSED', 'Converted and disqualified leads are closed');
  }
  return serialize(await find(tx, id));
}

const create = defineAction({
  id: 'M03.A01', key: 'leads.create', name: 'Create lead', risk: 'write',
  description: 'Capture a new sales prospect by name with optional source, contact ID and company ID.',
  input: z.strictObject({ ...fields, source: value.optional() }), output: lead,
  async handler(input, { db }) {
    return db.$transaction(async tx => {
      await validateLinks(tx, input);
      return serialize(await tx.lead.create({ data: { ...input, answers: {} }, include }));
    });
  },
});
const get = defineAction({
  id: 'M03.A02', key: 'leads.get', name: 'Get lead details', risk: 'read',
  description: 'Read lead owner, qualification answers, score, source and conversion by ID.',
  input: identifier, output: lead,
  async handler({ leadId }, { db }) { return serialize(await find(db, leadId)); },
});
const search = defineAction({
  id: 'M03.A03', key: 'leads.search', name: 'Search leads', risk: 'read',
  description: 'Find prospects by name, email, phone, status, source, owner ID, contact ID, company ID, creation range or minimum score.',
  input: z.strictObject({
    query: value.optional(), status: status.optional(), source: value.optional(), ownerId: value.optional(),
    contactId: value.optional(), companyId: value.optional(), minScore: score.optional(),
    createdFrom: z.iso.datetime({ offset: true }).optional(), createdBefore: z.iso.datetime({ offset: true }).optional(),
    offset: z.int().min(0).default(0), limit: z.int().min(1).max(100).default(20),
  }),
  output: z.object({ leads: z.array(lead), total: z.number() }),
  async handler({ query, offset, limit, createdFrom, createdBefore, minScore, ...filters }, { db }) {
    const where: Prisma.LeadWhereInput = {
      ...filters, createdAt: { gte: createdFrom, lt: createdBefore }, score: { gte: minScore },
      OR: query ? [{ name: { contains: query } }, { email: { contains: query } }, { phone: { contains: query } }] : undefined,
    };
    const [rows, total] = await db.$transaction([
      db.lead.findMany({ where, include, take: limit, skip: offset, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] }),
      db.lead.count({ where }),
    ]);
    return { leads: rows.map(serialize), total };
  },
});
const update = defineAction({
  id: 'M03.A04', key: 'leads.update', name: 'Update lead details', risk: 'write',
  description: 'Edit prospect name, phone, email, notes or linked contact and company.',
  input: identifier.extend(z.object(fields).partial().shape), output: lead,
  async handler({ leadId, ...data }, { db }) {
    if (!Object.keys(data).length) throw new ActionError('INVALID_INPUT', 'Provide a field to update');
    return db.$transaction(async tx => {
      await validateLinks(tx, data);
      return change(tx, leadId, data);
    });
  },
});
const assign = defineAction({
  id: 'M03.A05', key: 'leads.assign_owner', name: 'Assign lead owner', risk: 'write',
  description: 'Route a lead to an active user by exact full name, email or ID.',
  input: identifier.extend({ owner: value }), output: lead,
  async handler({ leadId, owner }, { db }) {
    return db.$transaction(async tx => change(tx, leadId, { ownerId: await resolveManager(tx, owner) }));
  },
});
const source = defineAction({
  id: 'M03.A06', key: 'leads.set_source', name: 'Set lead source', risk: 'write',
  description: 'Record the campaign or channel that generated a prospect.',
  input: identifier.extend({ source: value }), output: lead,
  async handler({ leadId, source }, { db }) { return db.$transaction(tx => change(tx, leadId, { source })); },
});
const qualify = defineAction({
  id: 'M03.A07', key: 'leads.record_answers', name: 'Record qualification answers', risk: 'write',
  description: 'Save question and answer pairs while retaining other qualification answers.',
  input: identifier.extend({ answers }), output: lead,
  async handler({ leadId, answers: additions }, { db }) {
    return db.$transaction(async tx => {
      const previous = answers.parse((await find(tx, leadId)).answers);
      return change(tx, leadId, { answers: { ...previous, ...additions } });
    });
  },
});
const scoring = defineAction({
  id: 'M03.A08', key: 'leads.update_score', name: 'Update lead score', risk: 'write',
  description: 'Set lead score to an integer from 0 to 100.',
  input: identifier.extend({ score }), output: lead,
  async handler({ leadId, score }, { db }) { return db.$transaction(tx => change(tx, leadId, { score })); },
});

async function review(tx: Tx, leadId: string, title: string, description: string, confirmLabel: string) {
  const row = await find(tx, leadId);
  if (row.status !== 'new') throw new ActionError('LEAD_CLOSED', 'Lead is already closed');
  return {
    title, description, confirmLabel, outcome: row.name + ' was ' + (confirmLabel === 'Convert' ? 'converted to an opportunity.' : 'disqualified.'),
    records: [{ id: leadId, name: row.name, label: 'Lead', email: row.email, phone: row.phone, updatedAt: row.updatedAt.toISOString() }],
    relationshipIds: [row.ownerId, row.companyId, row.contactId].filter((id): id is string => !!id),
  };
}
const disqualify = defineAction({
  id: 'M03.A09', key: 'leads.disqualify', name: 'Disqualify lead with reason', risk: 'confirmation_required',
  description: 'Close a lead as disqualified after review. A reason is required.',
  input: identifier.extend({ reason: value }), output: lead,
  preview: (tx, input) => review(tx, input.leadId, 'Disqualify lead?', input.reason, 'Disqualify'),
  async handler({ leadId, reason }, { db, transaction }) {
    return companyTransaction(transaction ?? db, tx => change(tx, leadId, { status: 'disqualified', reason }));
  },
});
const convert = defineAction({
  id: 'M03.A10', key: 'leads.convert', name: 'Convert lead to opportunity', risk: 'confirmation_required',
  description: 'After review create one opportunity for the lead with its current owner and close the lead.',
  input: identifier.extend({ opportunityName: value.optional() }), output: lead,
  async preview(tx, input) {
    const row = await find(tx, input.leadId);
    return review(tx, row.id, 'Convert lead?', 'Create opportunity “' + (input.opportunityName ?? row.name) + '” and close this lead.', 'Convert');
  },
  async handler({ leadId, opportunityName }, { db, transaction }) {
    return companyTransaction(transaction ?? db, async tx => {
      const row = await change(tx, leadId, { status: 'converted' });
      await tx.opportunity.create({ data: { name: opportunityName ?? row.name, leadId, ownerId: row.ownerId } });
      return serialize(await find(tx, leadId));
    });
  },
});

export const leadsModule: BusinessModule = {
  id: 'M03', key: 'leads', name: 'Leads', description: 'Capture, qualify and route prospective customers.',
  actions: [create, get, search, update, assign, source, qualify, scoring, disqualify, convert],
};
