import { processReports } from './modules/crm/reports.ts';
import { contentRoutes } from './api/content-preview.ts';
import { bookingPreview } from './api/booking-preview.ts';
import { processAutomations } from './modules/crm/automation-worker.ts';
import { processDueMessages } from './modules/crm/delivery.ts';
import Fastify from 'fastify';
import { createAgentProvider } from '@ask-ai/agent/provider';
import type { AgentProvider } from '@ask-ai/agent/types';
import { contactRoutes } from './api/contacts/routes.ts';
import { conversationRoutes } from './api/conversations/routes.ts';
import type { PrismaClient } from './database/generated/client.ts';
import { chatRoutes } from './api/chat/routes.ts';
import { healthRoutes } from './api/health/routes.ts';
import { actionRoutes } from './api/actions/routes.ts';
import { createDatabaseClient } from './database/client.ts';
import { createActionRegistry } from './registry/index.ts';
import type { ActionRegistry } from './registry/action-registry.ts';

export function createApp(options: { logger?: boolean; registry?: ActionRegistry; provider?: AgentProvider; db?: PrismaClient } = {}) {
  const app = Fastify({ logger: options.logger ?? false });
  const db = options.db ?? createDatabaseClient();
  const registry = options.registry ?? createActionRegistry();
  app.get<{ Params: { slug: string } }>('/booking/:slug', async (request, reply) => {
    reply.header('Cache-Control', 'no-store').header('Content-Security-Policy', "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'");
    const html = await bookingPreview(db, request.params.slug);
    if (!html) return reply.code(404).send({ message: 'Booking page unavailable' });
    return reply.type('text/html; charset=utf-8').send(html);
  });
  contentRoutes(app, db);
  app.register(healthRoutes);
  app.register(chatRoutes, { provider: options.provider ?? createAgentProvider(), db });
  app.register(conversationRoutes, { db, registry });
  app.register(contactRoutes, { db });
  app.register(actionRoutes, { registry, context: { db } });
  let timer: ReturnType<typeof setInterval> | undefined;
  let pending: Promise<void> | undefined;
  function tick() {
    pending ??= (async () => {
      for (const channel of ['sms', 'email'] as const) await processDueMessages(db, channel);
      await processAutomations(db);
      await processReports(db);
    })().catch(error => app.log.error(error)).finally(() => { pending = undefined; });
    return pending;
  }
  app.addHook('onReady', async () => {
    await tick();
    timer = setInterval(tick, 5000);
    timer.unref();
  });
  app.addHook('onClose', async () => {
    clearInterval(timer);
    await pending;
    await db.$disconnect();
  });
  return app;
}
