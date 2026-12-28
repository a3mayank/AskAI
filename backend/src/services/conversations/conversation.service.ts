import { ConversationError } from './conversation.error.ts';
export { ConversationError } from './conversation.error.ts';
import { confirmationFields } from './confirmations.ts';
import { randomUUID } from 'node:crypto';
import type { Prisma, PrismaClient } from '../../database/generated/client.ts';
import type { AgentEvent, ConversationMessage } from '@ask-ai/agent/types';

const executionLeaseMs = 5 * 60 * 1000;
export async function recoverExpiredExecution(db: Prisma.TransactionClient, conversationId: string) {
  const expired = await db.conversation.findFirst({ where: { id: conversationId, activeExecutionId: { not: null }, activeExecutionExpiresAt: { lt: new Date() } } });
  if (!expired?.activeExecutionId) return;
  const released = await db.conversation.updateMany({ where: { id: conversationId, activeExecutionId: expired.activeExecutionId, activeExecutionExpiresAt: { lt: new Date() } }, data: { activeExecutionId: null, activeExecutionExpiresAt: null } });
  if (released.count) await db.actionConfirmation.updateMany({ where: { executionId: expired.activeExecutionId, status: 'pending' }, data: { status: 'expired', decidedAt: new Date(), outcome: 'The original request was interrupted.' } });
  if (released.count) await db.chatExecution.updateMany({ where: { id: expired.activeExecutionId, status: 'running' }, data: { status: 'interrupted', finishedAt: new Date(), error: 'Execution interrupted before completion.' } });
}

export async function beginTurn(db: PrismaClient, input: { conversationId?: string; message: string; history: ConversationMessage[] }, provider = 'codex') {
  return db.$transaction(async (tx) => {
    const executionId = randomUUID();
    let conversationId = input.conversationId;
    if (conversationId) {
      if (!await tx.conversation.findUnique({ where: { id: conversationId } })) throw new ConversationError(404, 'Conversation not found');
      await recoverExpiredExecution(tx, conversationId);
    } else {
      const title = (input.history.find((message) => message.role === 'user')?.content ?? input.message).replace(/\s+/g, ' ').slice(0, 100);
      const conversation = await tx.conversation.create({ data: { title } });
      conversationId = conversation.id;
      if (input.history.length) await tx.chatMessage.createMany({ data: input.history.map((message, position) => ({ conversationId: conversation.id, position, ...message })) });
    }
    const claimed = await tx.conversation.updateMany({ where: { id: conversationId, activeExecutionId: null }, data: { activeExecutionId: executionId, activeExecutionExpiresAt: new Date(Date.now() + executionLeaseMs) } });
    if (!claimed.count) throw new ConversationError(409, 'This conversation already has an active request');
    await tx.actionConfirmation.updateMany({ where: { execution: { message: { conversationId } }, status: 'pending' }, data: { status: 'expired', decidedAt: new Date(), outcome: 'A newer request replaced this proposal.' } });
    const previous = await tx.chatMessage.findMany({ where: { conversationId }, orderBy: { position: 'desc' }, take: 100, include: { execution: { select: { status: true, confirmations: { select: { outcome: true } } } } } });
    const history: ConversationMessage[] = previous.reverse().filter((message) => (message.content || message.execution?.confirmations.some((item) => item.outcome)) && (message.role === 'user' || !message.execution || message.execution.status === 'completed')).map((message) => ({ role: message.role === 'user' ? 'user' : 'assistant', content: [message.content, ...(message.execution?.confirmations.map((item) => item.outcome) ?? [])].filter(Boolean).join('\n') }));
    const position = (previous.at(-1)?.position ?? -1) + 1;
    const userMessage = await tx.chatMessage.create({ data: { conversationId, position, role: 'user', content: input.message } });
    const assistant = await tx.chatMessage.create({ data: { conversationId, position: position + 1, role: 'assistant', content: '', execution: { create: { id: executionId, provider } } } });
    return { conversationId, userMessageId: userMessage.id, assistantMessageId: assistant.id, executionId, history };
  });
}

export type Turn = Awaited<ReturnType<typeof beginTurn>>;

export async function saveEvent(db: PrismaClient, turn: Turn, position: number, event: AgentEvent) {
  await db.$transaction(async (tx) => {
    const active = await tx.conversation.updateMany({ where: { id: turn.conversationId, activeExecutionId: turn.executionId }, data: { activeExecutionExpiresAt: new Date(Date.now() + executionLeaseMs) } });
    if (!active.count) throw new ConversationError(409, 'Execution is no longer active');
    await tx.chatExecutionEvent.create({ data: { executionId: turn.executionId, position, type: event.type, payload: JSON.parse(JSON.stringify(event)) as Prisma.InputJsonValue } });
    if (event.type === 'message') await tx.chatMessage.update({ where: { id: turn.assistantMessageId }, data: { content: event.text } });
  });
}

export async function finishTurn(db: PrismaClient, turn: Turn, position: number, result: { status: 'completed' | 'failed' | 'cancelled'; durationMs: number; firstUsefulResponseMs: number | null; error?: string }) {
  return db.$transaction(async (tx) => {
    const updated = await tx.chatExecution.updateMany({ where: { id: turn.executionId, status: 'running' }, data: { ...result, finishedAt: new Date() } });
    if (updated.count && result.status !== 'completed') await tx.actionConfirmation.updateMany({ where: { executionId: turn.executionId, status: 'pending' }, data: { status: 'expired', decidedAt: new Date(), outcome: 'The request did not complete.' } });
    const confirmations = await tx.actionConfirmation.findMany({ where: { executionId: turn.executionId }, select: confirmationFields });
    if (updated.count) {
      await tx.chatExecutionEvent.create({ data: { executionId: turn.executionId, position, type: 'done', payload: { type: 'done', failed: result.status !== 'completed', durationMs: result.durationMs, firstUsefulResponseMs: result.firstUsefulResponseMs } } });
    }
    await tx.conversation.updateMany({ where: { id: turn.conversationId, activeExecutionId: turn.executionId }, data: { activeExecutionId: null, activeExecutionExpiresAt: null } });
    return confirmations;
  });
}
