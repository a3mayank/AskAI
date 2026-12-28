import { emitEvent } from './triggers.ts';
import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import type { Prisma } from '../../database/generated/client.ts';
import { getContact } from './contacts/contact.service.ts';
import { getCompany, resolveManager } from './companies/company.service.ts';
import { operations, check, name, date, owner, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M06', 'tasks');
const identifier = z.strictObject({ taskId: name });
const priority = z.enum(['low', 'normal', 'high', 'urgent']);
const status = z.enum(['open', 'completed', 'cancelled']);
const description = z.string().max(5000);
const links = { leadId: name.optional(), companyId: name.optional(), contactId: name.optional(), opportunityId: name.optional() };
const record = z.object({
  id: name, title: name, description: description.nullable(), priority, status, dueAt: z.string().nullable(),
  ownerId: name.nullable(), owner: z.object({ name, email: z.string() }).nullable(),
  contactId: name.nullable(), companyId: name.nullable(), leadId: name.nullable(), opportunityId: name.nullable(),
  createdAt: z.string(), updatedAt: z.string(),
});
const include = { owner };
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.task.findUnique({ where: { id }, include }), 'Task not found');
}
async function edit(tx: Tx, id: string, data: Prisma.TaskUncheckedUpdateInput, expected = 'open') {
  const row = await get(tx, id);
  check(row.status === expected, 'Task must be ' + expected + ' for this action');
  return tx.task.update({ where: { id }, data, include });
}
export const tasksModule: BusinessModule = {
  id: 'M06', key: 'tasks', name: 'Tasks', description: 'Manage follow-ups, deadlines and assignments.',
  actions: [
    action(1, 'create', 'Create task', 'Create a follow-up task. Link CRM records by ID and optionally specify an owner and due timestamp.',
      z.strictObject({ ...links, title: name, description: description.optional(), priority: priority.optional(), dueAt: date.optional(), owner: name.optional() }),
      record, async (tx, { owner, dueAt, ...data }) => {
        if (data.contactId) await getContact(tx, data.contactId, true);
        if (data.companyId) await getCompany(tx, data.companyId);
        if (data.leadId) requireRecord(await tx.lead.findUnique({ where: { id: data.leadId } }), 'Lead not found');
        if (data.opportunityId) requireRecord(await tx.opportunity.findUnique({ where: { id: data.opportunityId } }), 'Opportunity not found');
        const ownerId = owner ? await resolveManager(tx, owner) : undefined;
        const saved = await tx.task.create({ data: { ...data, ownerId, dueAt: dueAt ? new Date(dueAt) : undefined }, include });
        if (saved.contactId) await emitEvent(tx, 'task.created', saved.id, saved.contactId, { title: saved.title });
        return saved;
      }),
    action(2, 'get', 'Get task details', 'Read task details, linked IDs, owner, deadline and status.',
      identifier, record, (tx, input) => get(tx, input.taskId)),
    action(3, 'search', 'Search tasks', 'Find tasks by title, description, linked CRM record, priority, owner, status or due range.',
      z.strictObject({ ...links, ...page, query: name.optional(), ownerId: name.optional(), status: status.optional(),
        priority: priority.optional(), dueFrom: date.optional(), dueBefore: date.optional() }),
      z.object({ tasks: z.array(record), total: z.int() }),
      async (tx, { query, offset, limit, dueFrom, dueBefore, ...filters }) => {
        const where = { ...filters, dueAt: { gte: dueFrom, lt: dueBefore },
          OR: query ? [{ title: { contains: query } }, { description: { contains: query } }] : undefined };
        const tasks = await tx.task.findMany({ where, include, take: limit, skip: offset, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] });
        return { tasks, total: await tx.task.count({ where }) };
      }),
    action(4, 'update_description', 'Update task description', 'Edit the instructions on an open task.',
      identifier.extend({ description }), record, (tx, input) => edit(tx, input.taskId, { description: input.description })),
    action(5, 'assign_owner', 'Assign task owner', 'Assign work to an active user by email, ID or full name.',
      identifier.extend({ owner: name }), record, async (tx, input) => edit(tx, input.taskId, { ownerId: await resolveManager(tx, input.owner) })),
    action(6, 'set_due_date', 'Set task due date', 'Provide a timestamp with timezone or null to remove the deadline.',
      identifier.extend({ dueAt: date.nullable() }), record, (tx, input) => edit(tx, input.taskId, { dueAt: input.dueAt ? new Date(input.dueAt) : null })),
    action(7, 'set_priority', 'Set task priority', 'Choose low, normal, high or urgent priority.',
      identifier.extend({ priority }), record, (tx, input) => edit(tx, input.taskId, { priority: input.priority })),
    action(8, 'complete', 'Mark task complete', 'Finish an open task.', identifier, record,
      (tx, input) => edit(tx, input.taskId, { status: 'completed' })),
    action(9, 'reopen', 'Reopen task', 'Restore completed work to the open list.', identifier, record,
      (tx, input) => edit(tx, input.taskId, { status: 'open' }, 'completed')),
    action(10, 'cancel', 'Cancel task', 'Permanently cancel an open task after confirmation.', identifier, record,
      (tx, input) => edit(tx, input.taskId, { status: 'cancelled' }), async (tx, input) => {
        const row = await get(tx, input.taskId);
        check(row.status === 'open', 'Only open tasks can be cancelled');
        return reviewRecord({ ...row, name: row.title }, 'Cancel task', 'Cancelled tasks cannot be reopened.', 'Cancel task', row.title + ' was cancelled.');
      }),
  ],
};
