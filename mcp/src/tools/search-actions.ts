import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { BackendClient } from '../clients/backend.client.ts';
import { toolResult } from './result.ts';

export function registerSearchActions(server: McpServer, backend: BackendClient) {
  server.registerTool('search_actions', {
    description: 'Search the business action catalog by module, action name or keywords. Returns identifiers and brief descriptions. Use several focused searches for complex workflows.',
    inputSchema: { query: z.string().describe('Business keywords or action name; empty lists actions'), limit: z.number().int().min(1).max(500).default(10) },
    annotations: { readOnlyHint: true },
  }, ({ query, limit }) => toolResult(() => backend.searchActions(query, limit)));
}
