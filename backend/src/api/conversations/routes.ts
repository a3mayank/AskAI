import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '../../database/generated/client.ts';
import { decideConfirmation, confirmationFields } from '../../services/conversations/confirmations.ts';
import type { ActionRegistry } from '../../registry/action-registry.ts';
import { z } from 'zod';
import { ConversationError, recoverExpiredExecution } from '../../services/conversations/conversation.service.ts';

export async function conversationRoutes(app: FastifyInstance, { db, registry }: { db: PrismaClient; registry: ActionRegistry }) {
  app.post<{ Params: { id: string; confirmationId: string } }>('/conversations/:id/confirmations/:confirmationId', async (request, reply) => {
    const decision = z.strictObject({ decision: z.enum(['confirm', 'cancel']) }).safeParse(request.body);
    if (!decision.success) return reply.code(400).send({ message: 'Choose confirm or cancel.' });
    try {
      return await decideConfirmation(db, registry, request.params.id, request.params.confirmationId, decision.data.decision);
    } catch (error) {
      if (error instanceof ConversationError) return reply.code(error.status).send({ message: error.message });
      throw error;
    }
  });
  app.get('/conversations', async () => db.conversation.findMany({
    select: { id: true, title: true, createdAt: true, updatedAt: true },
    orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }],
  }));
  app.get<{ Params: { id: string } }>('/conversations/:id', async (request, reply) => {
    const conversation = await db.$transaction(async (tx) => {
      await recoverExpiredExecution(tx, request.params.id);
      return tx.conversation.findUnique({ where: { id: request.params.id }, include: { messages: { orderBy: { position: 'asc' }, include: { execution: { include: { confirmations: { select: confirmationFields }, events: { orderBy: { position: 'asc' } } } } } } } });
    });
    if (!conversation) return reply.code(404).send({ message: 'Conversation not found' });
    return conversation;
  });
}
