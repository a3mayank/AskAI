import type { AgentEvent as ProviderEvent } from '@ask-ai/agent/types';
export type AgentEvent = ProviderEvent | { type: 'conversation'; conversationId: string; userMessageId: string; assistantMessageId: string; executionId: string } | { type: 'done'; confirmations?: ActionConfirmation[]; failed: boolean; durationMs: number; firstUsefulResponseMs: number | null };

export type ToolEvent = Extract<AgentEvent, { type: 'tool_started' | 'tool_completed' }>;
export type UsageEvent = Extract<AgentEvent, { type: 'usage' }>;
export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  progress?: string[];
  tools?: ToolEvent[];
  usage?: UsageEvent;
  durationMs?: number;
  error?: string;
  pending?: boolean;
  confirmations?: ActionConfirmation[];
}
export interface ProviderStatus { provider: string; available: boolean; authenticated: boolean; version?: string; message?: string }
export interface ModuleSummary { id: string; key: string; name: string; description: string; actionCount: number }

export interface ConversationSummary { id: string; title: string; createdAt: string; updatedAt: string }
export interface SavedMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  execution: null | {
    status: 'running' | 'completed' | 'failed' | 'cancelled' | 'interrupted';
    error: string | null;
    durationMs: number | null;
    confirmations: ActionConfirmation[];
    events: { payload: AgentEvent }[];
  };
}
export interface SavedConversation extends ConversationSummary { messages: SavedMessage[] }

export interface ActionConfirmation {
  id: string;
  actionKey: string;
  status: 'pending' | 'confirmed' | 'cancelled' | 'expired';
  outcome: string | null;
  preview: {
    title: string;
    description: string;
    records: { id: string; label: string; name: string; email: string | null; phone: string | null; ownerId?: string | null; emailAllowed?: boolean; smsAllowed?: boolean; phoneAllowed?: boolean; domain?: string | null; manager?: string; contactCount?: number; industry?: string | null }[];
    relationshipIds: string[];
    confirmLabel?: string;
    companyIds?: string[];
  };
}
