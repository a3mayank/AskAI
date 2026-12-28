import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BackendClient } from '../clients/backend.client.ts';
import { toolResult } from './result.ts';

export function registerDescribeAction(server: McpServer, backend: BackendClient) {
  server.registerTool('describe_action', {
    description: 'Get a business action’s input schema, output schema, description and confirmation requirement before execution.',
    inputSchema: { identifier: z.string().min(1).describe('Action key or reference ID returned by discovery') },
    annotations: { readOnlyHint: true },
  }, ({ identifier }) => toolResult(() => backend.describeAction(identifier)));
}
