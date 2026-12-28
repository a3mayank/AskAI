import { estimateCost, readRates } from '../../services/usage.ts';
import type { FastifyInstance } from 'fastify';
import type { AgentProvider, AgentEvent } from '@ask-ai/agent/types';
import type { PrismaClient } from '../../database/generated/client.ts';
import { Readable } from 'node:stream';
import { z } from 'zod';
import { beginTurn, saveEvent, finishTurn, ConversationError } from '../../services/conversations/conversation.service.ts';

const chatRequest = z.strictObject({
  message: z.string().trim().min(1).max(20000),
  conversationId: z.string().uuid().optional(),
  history: z.array(z.strictObject({ role: z.enum(['user', 'assistant']), content: z.string().max(50000) })).max(100).default([]),
});

export async function chatRoutes(app: FastifyInstance, options: { provider: AgentProvider; db: PrismaClient }) {
  const { db } = options;
  const rates = options.provider.name === 'agy' ? undefined : readRates(process.env);
  const starting = new Set<string>();
  app.get('/agent/status', async () => ({ provider: options.provider.name ?? 'codex', ...await options.provider.checkAvailability() }));

  app.post('/chat', async (request, reply) => {
    const parsed = chatRequest.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Invalid chat request', details: parsed.error.issues });
    const chat = parsed.data;
    if (chat.conversationId && starting.has(chat.conversationId)) return reply.code(409).send({ message: 'This conversation already has an active request' });
    if (chat.conversationId) starting.add(chat.conversationId);
    let turn: Awaited<ReturnType<typeof beginTurn>>;
    try { turn = await beginTurn(db, chat, options.provider.name); }
    catch (error) {
      if (error instanceof ConversationError) return reply.code(error.status).send({ message: error.message });
      throw error;
    } finally { if (chat.conversationId) starting.delete(chat.conversationId); }
    const controller = new AbortController();
    reply.raw.once('close', () => controller.abort());
    const started = performance.now();
    async function* stream() {
      let position = 0;
      let errorMessage: string | undefined;
      let firstUsefulResponseMs: number | null = null;
      let finished = false;
      const done = () => ({ type: 'done' as const, failed: Boolean(errorMessage) || controller.signal.aborted, durationMs: Math.round(performance.now() - started), firstUsefulResponseMs });
      async function persist(event: AgentEvent) { await saveEvent(db, turn, position++, event); return `data: ${JSON.stringify(event)}\n\n`; }
      async function finalize() {
        const result = done();
        const confirmations = await finishTurn(db, turn, position, { status: controller.signal.aborted ? 'cancelled' : errorMessage ? 'failed' : 'completed', durationMs: result.durationMs, firstUsefulResponseMs, error: controller.signal.aborted ? 'Request stopped.' : errorMessage });
        finished = true;
        return { ...result, confirmations };
      }
      try {
        yield `data: ${JSON.stringify({ type: 'conversation', conversationId: turn.conversationId, userMessageId: turn.userMessageId, assistantMessageId: turn.assistantMessageId, executionId: turn.executionId })}\n\n`;
        try {
          for await (const event of options.provider.execute({ executionId: turn.executionId, message: chat.message, history: turn.history, signal: controller.signal })) {
            if (controller.signal.aborted) break;
            if (event.type === 'error') errorMessage = event.message;
            if (firstUsefulResponseMs === null && usefulEvent(event)) {
              firstUsefulResponseMs = Math.round(performance.now() - started);
            }
            if (event.type === 'usage') {
              yield await persist({ ...event, estimatedUsd: estimateCost(event, rates) });
            } else {
              yield await persist(event);
            }
          }
        } catch (error) {
          errorMessage = error instanceof Error ? error.message : 'Agent execution failed';
          if (!controller.signal.aborted) yield await persist({ type: 'error', message: errorMessage });
        }
        const result = await finalize();
        if (!controller.signal.aborted) yield `data: ${JSON.stringify(result)}\n\n`;
      } finally {
        if (!finished) {
          controller.abort();
          await finalize();
        }
      }
    }
    return reply.header('Content-Type', 'text/event-stream; charset=utf-8')
      .header('Cache-Control', 'no-cache, no-transform')
      .header('X-Accel-Buffering', 'no')
      .send(Readable.from(stream()));
  });
}

// Discovery, error envelopes and tool starts are progress, not useful outcomes.
function usefulEvent(event: AgentEvent) {
  if (event.type !== 'tool_completed' || event.tool !== 'execute_action' || event.status !== 'completed' || event.error || !event.result) return false;
  return !(typeof event.result === 'object' && 'isError' in event.result && event.result.isError);
}
