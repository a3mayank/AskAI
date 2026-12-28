import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, name, page, owner, requireRecord, type Tx } from './operations.ts';
import { resolveManager } from './companies/company.service.ts';

const action = operations('M11', 'conversations');
const identifier = z.strictObject({ conversationId: name.describe('CRM conversation ID, separate from the AskAI chat ID') });
export const entry = z.object({
  id: name, threadId: name, direction: z.enum(['inbound', 'outbound', 'internal']), body: z.string(),
  email: z.string().nullable(), subject: z.string().nullable(), templateVersionId: z.string().nullable(), phone: z.string().nullable(), status: z.enum(['draft', 'scheduled', 'cancelled', 'delivered', 'received', 'comment', 'blocked']),
  scheduledAt: z.string().nullable(), occurredAt: z.string(), updatedAt: z.string(),
});
const include = {
  owner, contact: { select: { firstName: true, lastName: true, phone: true, email: true, emailAllowed: true, smsAllowed: true } },
  entries: { where: { status: { in: ['received', 'delivered', 'comment'] } }, take: 1, orderBy: [{ occurredAt: 'desc' as const }, { id: 'desc' as const }] },
};
const summary = z.object({
  id: name, channel: name, contactId: name, ownerId: name.nullable(), owner: z.object({ name, email: z.string() }).nullable(),
  contact: z.object({ firstName: z.string(), lastName: z.string().nullable(), phone: z.string().nullable(), email: z.string().nullable(), emailAllowed: z.boolean(), smsAllowed: z.boolean() }),
  closedAt: z.string().nullable(), updatedAt: z.string(), unread: z.boolean(), unanswered: z.boolean(), entries: z.array(entry),
});
async function get(tx: Tx, id: string) {
  return requireRecord(await tx.crmThread.findUnique({ where: { id }, include }), 'CRM conversation not found');
}
const search = z.strictObject({ ...page, contactId: name.optional(), ownerId: name.optional(), channel: name.optional(),
  query: name.optional(), status: z.enum(['open', 'closed', 'all']).default('all'), unread: z.boolean().optional() });
const result = z.object({ conversations: z.array(summary), total: z.int() });
async function find(tx: Tx, input: z.output<typeof search>, unanswered?: boolean) {
  const { query, status, offset, limit, ...filters } = input;
  const where = { ...filters, unanswered, closedAt: status === 'all' ? undefined : status === 'open' ? null : { not: null },
    OR: query ? [
      { contact: { AND: query.split(/\s+/).slice(0, 20).map(part => ({ OR: [{ firstName: { contains: part } }, { lastName: { contains: part } }, { phone: { contains: part } }, { email: { contains: part } }] })) } },
      { entries: { some: { OR: [{ body: { contains: query } }, { subject: { contains: query } }], status: { in: ['received', 'delivered', 'comment'] } } } },
    ] : undefined };
  return { conversations: await tx.crmThread.findMany({ where, include, skip: offset, take: limit, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }] }),
    total: await tx.crmThread.count({ where }) };
}
function flag(number: number, key: string, title: string, change: { unread: boolean } | 'close' | 'reopen') {
  return action(number, key, title, title + ' for this CRM thread without sending a message.', identifier, summary, async (tx, data) => {
    const current = await get(tx, data.conversationId);
    const patch = typeof change === 'string' ? { closedAt: change === 'close' ? current.closedAt ?? new Date() : null } : change;
    return tx.crmThread.update({ where: { id: current.id }, data: patch, include });
  });
}
const timeline = { status: { in: ['received', 'delivered', 'comment'] } };
export const conversationsModule: BusinessModule = {
  id: 'M11', key: 'conversations', name: 'Conversations', description: 'CRM customer inbox, read state, assignments, comments and unanswered threads.',
  actions: [
    action(1, 'get', 'Get conversation', 'Read a CRM thread and its newest messages and internal comments. Page backwards with offset.',
      identifier.extend(page), summary.extend({ total: z.int() }), async (tx, { conversationId, limit, offset }) => {
        const row = await get(tx, conversationId);
        const where = { threadId: conversationId, ...timeline };
        const entries = await tx.crmEntry.findMany({ where, skip: offset, take: limit, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] });
        return { ...row, entries, total: await tx.crmEntry.count({ where }) };
      }),
    action(2, 'search', 'Search conversations', 'Find customer threads by name, phone, message, owner ID, channel, unread state or open/closed status.', search, result, (tx, input) => find(tx, input)),
    action(3, 'assign_owner', 'Assign conversation owner', 'Assign an active teammate by full name, email or ID. Null unassigns.',
      identifier.extend({ owner: name.nullable() }), summary, async (tx, data) => {
        await get(tx, data.conversationId);
        const ownerId = data.owner ? await resolveManager(tx, data.owner) : null;
        return tx.crmThread.update({ where: { id: data.conversationId }, data: { ownerId }, include });
      }),
    flag(4, 'mark_read', 'Mark conversation read', { unread: false }),
    flag(5, 'mark_unread', 'Mark conversation unread', { unread: true }),
    flag(6, 'close', 'Close conversation', 'close'),
    flag(7, 'reopen', 'Reopen conversation', 'reopen'),
    action(8, 'comment', 'Add internal comment', 'Save a team-only note on the CRM thread. This does not reply to the customer.',
      identifier.extend({ body: z.string().trim().min(1).max(5000) }), entry, async (tx, input) => {
        const row = await get(tx, input.conversationId);
        await tx.crmThread.update({ where: { id: row.id }, data: { updatedAt: new Date() } });
        return tx.crmEntry.create({ data: { threadId: row.id, direction: 'internal', status: 'comment', body: input.body } });
      }),
    action(9, 'summarize', 'Summarize conversation history', 'Return message counts and latest customer text, reply and internal comment for a CRM thread.',
      identifier, z.object({ conversationId: name, summary: z.string(), unanswered: z.boolean(), unread: z.boolean() }),
      async (tx, { conversationId }) => {
        const row = await get(tx, conversationId);
        const lines = [row.closedAt ? 'Closed' : 'Open', row.unanswered ? 'Awaiting reply' : 'No pending reply'];
        for (const [status, label] of [['received', 'Inbound'], ['delivered', 'Replies'], ['comment', 'Internal comments']] as const) {
          const where = { threadId: row.id, status };
          const last = await tx.crmEntry.findFirst({ where, orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }] });
          lines.push(label + ' (' + await tx.crmEntry.count({ where }) + ')' + (last ? ': ' + [last.subject, last.body].filter(Boolean).join(' · ').slice(0, 400) : ''));
        }
        return { conversationId, summary: lines.join('\n'), unread: row.unread, unanswered: row.unanswered };
      }),
    action(10, 'unanswered', 'List unanswered conversations', 'Find open customer threads awaiting a reply. Reading or commenting does not answer them.',
      search.omit({ status: true }), result, (tx, data) => find(tx, { ...data, status: 'open' }, true)),
  ],
};
