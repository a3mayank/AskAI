import { isDeepStrictEqual } from 'node:util';
import type { Prisma, PrismaClient } from '../../database/generated/client.ts';
import type { ActionRegistry } from '../../registry/action-registry.ts';
import { ActionError } from '../../registry/action.ts';
import type { RegisteredAction } from '../../registry/action.ts';
import { ConversationError } from './conversation.error.ts';

export const confirmationFields = {
  id: true, actionKey: true, preview: true, status: true, outcome: true, createdAt: true, decidedAt: true,
} as const;

export async function requestConfirmation(db: PrismaClient, executionId: string, action: RegisteredAction, input: unknown) {
  const { key: actionKey, preview: buildPreview } = action;
  if (!buildPreview) throw new ActionError('INVALID_INPUT', 'Missing action preview');
  await db.$transaction(async (tx) => {
    const execution = await tx.chatExecution.findFirst({ where: {
      id: executionId, status: 'running', message: { conversation: { activeExecutionId: executionId, activeExecutionExpiresAt: { gt: new Date() } } },
    } });
    if (!execution) throw new ActionError('INVALID_EXECUTION', 'This chat execution is no longer active');
    const preview = await buildPreview(tx, input);
    const key = { executionId, actionKey, input: JSON.stringify(input) };
    await tx.actionConfirmation.upsert({ where: { executionId_actionKey_input: key }, create: { ...key, preview }, update: {} });
  });
}

export async function decideConfirmation(db: PrismaClient, registry: ActionRegistry, conversationId: string, id: string, decision: 'confirm' | 'cancel') {
  return db.$transaction(async (tx) => {
    const scope = { id, execution: { message: { conversationId } } };
    const claimed = await tx.actionConfirmation.updateMany({
      where: { ...scope, status: 'pending', execution: { status: 'completed', message: { conversationId, conversation: { activeExecutionId: null } } } },
      data: { status: 'processing' },
    });
    const request = await tx.actionConfirmation.findFirst({ where: scope });
    if (!request) throw new ConversationError(404, 'Confirmation not found');
    if (!claimed.count) {
      if (request.status === (decision === 'confirm' ? 'confirmed' : 'cancelled')) {
        return tx.actionConfirmation.findUniqueOrThrow({ where: { id }, select: confirmationFields });
      }
      throw new ConversationError(409, 'This request is no longer available. Reload the conversation.');
    }
    const input = JSON.parse(request.input);
    const action = registry.get(request.actionKey);
    if (!action.preview || action.risk !== 'confirmation_required') throw new ConversationError(409, 'The action definition changed.');
    const finish = (status: string, outcome: string) => tx.actionConfirmation.update({
      where: { id }, data: { status, outcome, decidedAt: new Date() }, select: confirmationFields,
    });
    if (decision === 'cancel') return finish('cancelled', `${action.name} cancelled. No records were changed by this request.`);
    let current;
    try { current = await action.preview(tx, input); }
    catch (error) {
      if (error instanceof ActionError) return finish('expired', 'A record is no longer available. Request a new preview.');
      throw error;
    }
    if (!isDeepStrictEqual(current, request.preview)) return finish('expired', 'The records changed after this preview. Request a new preview to review the latest details.');
    await action.execute(input, { db, transaction: tx, confirmed: true });
    if (current.outcome) return finish('confirmed', current.outcome);
    const [source, target] = current.records;
    return finish('confirmed', target ? `Merged ${source!.name} (${source!.id}) into ${target.name} (${target.id}).` : `Archived ${source!.name} (${source!.id}).`);
  });
}
