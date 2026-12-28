import { AgyProvider } from './agy/index.ts';
import { CodexProvider } from './codex/index.ts';
import type { AgentProvider } from './provider.interface.ts';

export function createAgentProvider(name = process.env.AGENT_PROVIDER ?? 'agy'): AgentProvider {
  if (name === 'agy') return new AgyProvider();
  if (name === 'codex') return new CodexProvider();
  throw new Error(`Unsupported agent provider: ${name}`);
}
