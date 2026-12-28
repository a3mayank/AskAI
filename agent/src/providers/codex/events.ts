import type { AgentEvent } from '../provider.interface.ts';

type JsonObject = Record<string, unknown>;
function object(value: unknown): JsonObject { return value !== null && typeof value === 'object' ? value as JsonObject : {}; }
function string(value: unknown): string { return typeof value === 'string' ? value : ''; }
function number(value: unknown): number { return typeof value === 'number' ? value : 0; }

export function parseCodexEvent(line: string): AgentEvent | undefined {
  const event = object(JSON.parse(line));
  const item = object(event.item);
  if (event.type === 'thread.started') return { type: 'session', id: string(event.thread_id) };
  if (event.type === 'item.started' || event.type === 'item.completed') {
    if (item.type === 'mcp_tool_call') return {
      type: event.type === 'item.started' ? 'tool_started' : 'tool_completed',
      id: string(item.id), server: string(item.server), tool: string(item.tool), status: string(item.status),
      arguments: item.arguments, result: item.result, error: item.error,
    };
    if (event.type === 'item.completed' && item.type === 'agent_message') return { type: 'message', text: string(item.text) };
  }
  if (event.type === 'turn.completed') {
    const usage = object(event.usage);
    return { type: 'usage', inputTokens: number(usage.input_tokens), cachedInputTokens: number(usage.cached_input_tokens), outputTokens: number(usage.output_tokens) };
  }
  if (event.type === 'turn.failed' || event.type === 'error') return { type: 'error', message: string(object(event.error).message) || string(event.message) || 'Codex execution failed' };
  return undefined;
}
