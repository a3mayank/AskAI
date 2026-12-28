export interface ConversationMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AgentRequest {
  executionId?: string;
  message: string;
  history?: ConversationMessage[];
  signal?: AbortSignal;
}

export type AgentEvent =
  | { type: 'session'; id: string }
  | { type: 'tool_started' | 'tool_completed'; id: string; tool: string; server: string; status?: string; arguments?: unknown; result?: unknown; error?: unknown }
  | { type: 'message'; text: string }
  | { type: 'usage'; inputTokens: number; cachedInputTokens: number; outputTokens: number; estimatedUsd?: number }
  | { type: 'error'; message: string };

export interface ProviderStatus {
  available: boolean;
  authenticated: boolean;
  version?: string;
  message?: string;
}

export interface AgentProvider {
  readonly name?: string;
  checkAvailability(): Promise<ProviderStatus>;
  execute(request: AgentRequest): AsyncIterable<AgentEvent>;
}
