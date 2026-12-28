import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { requestConfirmation } from '../../services/conversations/confirmations.ts';
import type { ActionRegistry } from '../../registry/action-registry.ts';
import { ActionError, type ActionContext } from '../../registry/action.ts';

export async function actionRoutes(app: FastifyInstance, options: { registry: ActionRegistry; context: ActionContext }) {
  const { registry, context } = options;
  app.get('/modules', async () => registry.listModules());

  app.get('/actions', async (request, reply) => {
    const query = z.object({ q: z.string().optional(), limit: z.coerce.number().int().min(1).max(500).default(10) }).safeParse(request.query);
    if (!query.success) return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Invalid search query', details: query.error.issues });
    return registry.search(query.data.q, query.data.limit);
  });

  app.post('/actions/candidates', async (request, reply) => {
    const input = z.strictObject({ query: z.string().max(20000), context: z.string().max(4000).default('') }).safeParse(request.body);
    if (!input.success) return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Invalid action discovery request' });
    return registry.candidates(input.data.query, input.data.context);
  });

  app.get<{ Params: { identifier: string } }>('/actions/:identifier', async (request, reply) => {
    try {
      const { execute: _execute, preview: _preview, ...metadata } = registry.get(request.params.identifier);
      return metadata;
    } catch (error) {
      if (error instanceof ActionError) return reply.code(404).send({ code: error.code, message: error.message });
      throw error;
    }
  });

  app.post<{ Params: { identifier: string } }>('/actions/:identifier/execute', async (request, reply) => {
    try {
      const body = z.object({ input: z.unknown() }).strict().safeParse(request.body);
      if (!body.success) return reply.code(400).send({ code: 'INVALID_INPUT', message: 'Expected an input object', details: body.error.issues });
      const action = registry.get(request.params.identifier);
      const executionId = request.headers['x-ask-ai-execution'];
      const result = await action.execute(body.data.input, {
        ...context,
        requestConfirmation: typeof executionId === 'string'
          ? (key, input) => requestConfirmation(context.db, executionId, registry.get(key), input)
          : undefined,
      });
      return { actionId: action.id, actionKey: action.key, result };
    } catch (error) {
      if (error instanceof ActionError) {
        const status = error.code === 'ACTION_NOT_FOUND' ? 404 : error.code === 'CONFIRMATION_REQUIRED' ? 409 : error.code === 'INVALID_OUTPUT' ? 500 : 400;
        return reply.code(status).send({ code: error.code, message: error.message, details: error.details });
      }
      throw error;
    }
  });
}
