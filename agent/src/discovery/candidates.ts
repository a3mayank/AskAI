import type { AgentRequest } from '../providers/provider.interface.ts';

export interface ActionCandidates {
  catalogSize: number;
  actions: { id: string; key: string; name: string; description: string; risk: string; inputSchema: Record<string, unknown> }[];
}

export async function loadCandidates(backendUrl: string, request: AgentRequest): Promise<ActionCandidates | undefined> {
  try {
    const context = (request.history ?? []).slice(-4).map((message) => message.content).join('\n').slice(-4000);
    const timeout = AbortSignal.timeout(1500);
    const signal = request.signal ? AbortSignal.any([request.signal, timeout]) : timeout;
    const response = await fetch(new URL('/actions/candidates', backendUrl), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: request.message, context }), signal,
    });
    if (!response.ok) return undefined;
    const result = await response.json() as ActionCandidates;
    if (!Array.isArray(result.actions) || typeof result.catalogSize !== 'number') return undefined;
    return result;
  } catch { return undefined; }
}
