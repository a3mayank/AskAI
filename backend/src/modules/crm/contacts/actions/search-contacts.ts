import { z } from 'zod';
import { defineAction } from '../../../../registry/action.ts';
import { contactSchema, id, serializeContact } from '../contact.schema.ts';
import type { Prisma } from '../../../../database/generated/client.ts';

export const searchContacts = defineAction({
  id: 'M01.A03', key: 'contacts.search', name: 'Search contacts', description: 'Find contacts by name, email, phone, owner, or archive status; supports pagination.', risk: 'read',
  input: z.strictObject({ query: z.string().trim().optional(), ownerId: id.optional(), includeArchived: z.boolean().default(false), limit: z.number().int().min(1).max(100).default(20), offset: z.number().int().min(0).default(0) }),
  output: z.object({ contacts: z.array(contactSchema), total: z.number().int(), offset: z.number().int() }),
  async handler(input, { db }) {
    const where: Prisma.ContactWhereInput = {
      ...(input.includeArchived ? {} : { archivedAt: null }), ownerId: input.ownerId,
      AND: (input.query ?? '').split(/\s+/).filter(Boolean).map((term) => ({ OR: [{ firstName: { contains: term } }, { lastName: { contains: term } }, { email: { contains: term } }, { phone: { contains: term } }] })),
    };
    const [contacts, total] = await db.$transaction([db.contact.findMany({ where, orderBy: [{ firstName: 'asc' }, { id: 'asc' }], take: input.limit, skip: input.offset }), db.contact.count({ where })]);
    return { contacts: contacts.map(serializeContact), total, offset: input.offset };
  },
});
