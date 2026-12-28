import type { AgentEvent, ModuleSummary, ProviderStatus, ConversationSummary, SavedConversation } from '../types/chat.ts';

async function get<T>(path: string): Promise<T> {
  const response = await fetch(`/api${path}`);
  if (!response.ok) throw new Error(`Request failed (${response.status})`);
  return response.json() as Promise<T>;
}
export const getStatus = () => get<ProviderStatus>('/agent/status');
export const getModules = () => get<ModuleSummary[]>('/modules');
export const getConversations = () => get<ConversationSummary[]>('/conversations');
export const getConversation = (id: string) => get<SavedConversation>(`/conversations/${encodeURIComponent(id)}`);

export async function* streamChat(message: string, conversationId: string | undefined, signal: AbortSignal): AsyncGenerator<AgentEvent> {
  const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message, conversationId }), signal });
  if (!response.ok || !response.body) {
    const error = await response.json().catch(() => ({}));
    throw new Error(error.message ?? `Chat request failed (${response.status})`);
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let boundary: number;
      while ((boundary = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, boundary);
        buffer = buffer.slice(boundary + 2);
        const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trimStart()).join('\n');
        if (data) yield JSON.parse(data) as AgentEvent;
      }
      if (done) break;
    }
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}

export async function decideConfirmation(conversationId: string, id: string, decision: 'confirm' | 'cancel') {
  const response = await fetch(`/api/conversations/${encodeURIComponent(conversationId)}/confirmations/${encodeURIComponent(id)}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ decision }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message ?? 'Could not save the decision.');
  return data as import('../types/chat.ts').ActionConfirmation;
}
