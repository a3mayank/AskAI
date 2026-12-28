import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BackendClient } from '../clients/backend.client.ts';
import { toolResult } from './result.ts';

export function registerExecuteAction(server: McpServer, backend: BackendClient) {
  server.registerTool('execute_action', {
    description: 'Execute a registered business action using its exact input schema. Returns actual backend results or errors. Confirmation-required operations are blocked pending user approval.',
    inputSchema: { identifier: z.string().min(1), input: z.record(z.string(), z.unknown()) },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false },
  }, ({ identifier, input }) => toolResult(() => backend.executeAction(identifier, input)));
}
