import { z } from 'zod';
import { defineAction } from '../../../../registry/action.ts';
import { id } from '../contact.schema.ts';
import { getContact } from '../contact.service.ts';

export const viewContactActivity = defineAction({
  id: 'M01.A10', key: 'contacts.view_activity_timeline', name: 'View contact activity timeline', description: 'List recent contact changes, ownership, preferences, relationships and merge activity.', risk: 'read',
  input: z.strictObject({ contactId: id, limit: z.number().int().min(1).max(100).default(20), offset: z.number().int().min(0).default(0) }),
  output: z.object({ activities: z.array(z.object({ id, contactId: id, action: z.string(), details: z.string(), createdAt: z.iso.datetime() })), total: z.number().int() }),
  async handler(input, { db }) {
    await getContact(db, input.contactId);
    const where = { OR: [{ contactId: input.contactId }, { contact: { mergedIntoId: input.contactId } }] };
    const [activities, total] = await db.$transaction([db.contactActivity.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: input.limit, skip: input.offset }), db.contactActivity.count({ where })]);
    return { activities: activities.map((activity) => ({ ...activity, createdAt: activity.createdAt.toISOString() })), total };
  },
});
