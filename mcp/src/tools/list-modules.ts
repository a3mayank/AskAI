import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { BackendClient } from '../clients/backend.client.ts';
import { toolResult } from './result.ts';

export function registerListModules(server: McpServer, backend: BackendClient) {
  server.registerTool('list_modules', {
    description: 'List available business modules and their registered action counts.',
    annotations: { readOnlyHint: true },
  }, () => toolResult(() => backend.listModules()));
}
