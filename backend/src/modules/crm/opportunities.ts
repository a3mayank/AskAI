import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { resolveManager } from './companies/company.service.ts';
import { operations, check, name, date, owner, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M04', 'opportunities');
const identifier = z.strictObject({ opportunityId: name });
const amount = z.number().min(0).max(1e12).multipleOf(0.01);
const status = z.enum(['open', 'won', 'lost']);
const include = { owner, stage: { include: { pipeline: { select: { name: true } } } } };
const record = z.object({
  id: name, name, status, amount: z.string(), expectedClose: z.string().nullable(),
  leadId: name.nullable(), ownerId: name.nullable(), owner: z.object({ name, email: z.string() }).nullable(),
  stageId: name.nullable(), stage: z.object({ name, pipelineId: name, probability: z.number(), pipeline: z.object({ name }) }).nullable(),
  updatedAt: z.string(), createdAt: z.string(),
});
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.opportunity.findUnique({ where: { id }, include }), 'Opportunity not found');
}
async function update(tx: Tx, id: string, data: { amount?: number; ownerId?: string; stageId?: string; expectedClose?: Date | null; status?: string }) {
  const row = await get(tx, id);
  check(row.status === 'open', 'Reopen the closed opportunity before editing it');
  return tx.opportunity.update({ where: { id }, data, include });
}
function close(number: number, result: 'won' | 'lost') {
  return action(number, 'mark_' + result, 'Mark opportunity ' + result, 'Close this open deal as ' + result + ' after confirmation.',
    identifier, record, (tx, input) => update(tx, input.opportunityId, { status: result }),
    async (tx, input) => {
      const row = await get(tx, input.opportunityId);
      check(row.status === 'open', 'Deal is already closed');
      return reviewRecord(row, 'Close opportunity', 'Mark this deal worth ' + row.amount + ' as ' + result + '?',
        'Mark ' + result, row.name + ' was marked ' + result + '.');
    });
}
export const opportunitiesModule: BusinessModule = {
  id: 'M04', key: 'opportunities', name: 'Opportunities', description: 'Track sales deals through pipeline stages.',
  actions: [
    action(1, 'create', 'Create opportunity', 'Create a standalone deal. For a lead use leads.convert instead.',
      z.strictObject({ name, amount: amount.optional(), stageId: name.optional() }), record,
      async (tx, data) => {
        if (data.stageId) check(!!await tx.stage.findFirst({ where: { id: data.stageId, pipeline: { archivedAt: null } } }), 'Select an active stage');
        return tx.opportunity.create({ data, include });
      }),
    action(2, 'get', 'Get opportunity details', 'Inspect deal owner, value, stage and close date.', identifier, record,
      (tx, input) => get(tx, input.opportunityId)),
    action(3, 'search', 'Search opportunities', 'Find deals by name, lead, owner, pipeline, stage or outcome.',
      z.strictObject({ ...page, query: name.optional(), status: status.optional(), stageId: name.optional(),
        pipelineId: name.optional(), ownerId: name.optional(), leadId: name.optional() }),
      z.object({ opportunities: z.array(record), total: z.number() }),
      async (tx, { query, pipelineId, offset, limit, ...filters }) => {
        const where = { ...filters, name: { contains: query }, stage: pipelineId ? { pipelineId } : undefined };
        const opportunities = await tx.opportunity.findMany({ where, include, take: limit, skip: offset, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] });
        return { opportunities, total: await tx.opportunity.count({ where }) };
      }),
    action(4, 'update_value', 'Update opportunity value', 'Set a nonnegative deal amount with up to two decimal places.',
      identifier.extend({ amount }), record, (tx, input) => update(tx, input.opportunityId, { amount: input.amount })),
    action(5, 'move_stage', 'Move opportunity to stage', 'Move an open deal to an active pipeline stage by stage ID.',
      identifier.extend({ stageId: name }), record, async (tx, input) => {
        check(!!await tx.stage.findFirst({ where: { id: input.stageId, pipeline: { archivedAt: null } } }), 'Select an active stage');
        return update(tx, input.opportunityId, { stageId: input.stageId });
      }),
    action(6, 'assign_owner', 'Assign opportunity owner', 'Assign a deal to an active user by full name, ID or email.',
      identifier.extend({ owner: name }), record, async (tx, input) => update(tx, input.opportunityId, { ownerId: await resolveManager(tx, input.owner) })),
    action(7, 'set_close_date', 'Set expected close date', 'Set the expected close timestamp with timezone or clear with null.',
      identifier.extend({ expectedClose: date.nullable() }), record,
      (tx, input) => update(tx, input.opportunityId, { expectedClose: input.expectedClose ? new Date(input.expectedClose) : null })),
    close(8, 'won'), close(9, 'lost'),
    action(10, 'reopen', 'Reopen closed opportunity', 'Return a won or lost deal to open status.', identifier, record,
      async (tx, { opportunityId }) => {
        const row = await get(tx, opportunityId);
        check(row.status !== 'open', 'Deal is already open');
        if (row.stageId) check(!!await tx.stage.findFirst({ where: { id: row.stageId, pipeline: { archivedAt: null } } }), 'Pipeline is archived');
        return tx.opportunity.update({ where: { id: opportunityId }, data: { status: 'open' }, include });
      }),
  ],
};
