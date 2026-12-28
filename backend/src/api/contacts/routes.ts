import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../database/generated/client.ts';
import { serializeContact } from '../../modules/crm/contacts/contact.schema.ts';

export async function contactRoutes(app: FastifyInstance, { db }: { db: PrismaClient }) {
  app.get<{ Params: { id: string } }>('/contacts/:id', async (request, reply) => {
    const record = await db.contact.findUnique({
      where: { id: request.params.id },
      include: {
        companies: { include: { company: { select: { id: true, name: true, archivedAt: true } } }, orderBy: { createdAt: 'desc' } },
        owner: { select: { id: true, name: true, active: true } },
        relationships: { include: { relatedContact: { select: { id: true, firstName: true, lastName: true, archivedAt: true } } }, orderBy: { createdAt: 'desc' } },
        relatedTo: { include: { contact: { select: { id: true, firstName: true, lastName: true, archivedAt: true } } }, orderBy: { createdAt: 'desc' } },
        mergedFrom: { select: { id: true, firstName: true, lastName: true } },
      },
    });
    if (!record) return reply.code(404).send({ message: 'Contact not found' });
    const { owner, relationships, relatedTo, mergedFrom, companies, ...contact } = record;
    return {
      ...serializeContact(contact), owner, mergedFrom, companies: companies.map(({ company }) => company),
      relationships: [
        ...relationships.map(({ id, type, relatedContact }) => ({ id, type, direction: 'outgoing', contact: relatedContact })),
        ...relatedTo.map(({ id, type, contact }) => ({ id, type, direction: 'incoming', contact })),
      ],
    };
  });
}
