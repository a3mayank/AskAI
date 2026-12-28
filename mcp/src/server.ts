import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { BackendClient } from './clients/backend.client.ts';
import { registerListModules } from './tools/list-modules.ts';
import { registerSearchActions } from './tools/search-actions.ts';
import { registerDescribeAction } from './tools/describe-action.ts';
import { registerExecuteAction } from './tools/execute-action.ts';

export function createMcpServer(backend = new BackendClient()) {
  const server = new McpServer({ name: 'ask-ai', version: '0.1.0' });
  registerListModules(server, backend);
  registerSearchActions(server, backend);
  registerDescribeAction(server, backend);
  registerExecuteAction(server, backend);
  return server;
}
