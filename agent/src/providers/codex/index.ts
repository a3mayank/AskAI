import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import type { AgentProvider, AgentRequest, AgentEvent, ProviderStatus } from '../provider.interface.ts';
import { loadCandidates } from '../../discovery/candidates.ts';
import { systemPrompt, optimizedSystemPrompt } from '../../prompts/system.ts';
import { parseCodexEvent } from './events.ts';

const runFile = promisify(execFile);
const mcpEntry = fileURLToPath(new URL('../../../../mcp/src/index.ts', import.meta.url));

export interface CodexOptions {
  executionId?: string;
  executable?: string;
  model?: string | null;
  backendUrl?: string;
  timeoutMs?: number;
  strategy?: 'baseline' | 'optimized';
  reasoningEffort?: string;
}

function resolveBackendUrl(options: CodexOptions) {
  return options.backendUrl ?? process.env.BACKEND_URL ?? `http://127.0.0.1:${process.env.BACKEND_PORT ?? 3000}`;
}

export function codexArguments(options: CodexOptions, workingDirectory: string): string[] {
  const backendUrl = resolveBackendUrl(options);
  return [
    'exec', '--json', '--ephemeral', '--skip-git-repo-check', '--ignore-user-config', '--sandbox', 'read-only',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '--no-subagents', '--color', 'never', '-C', workingDirectory,
    '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', `mcp_servers.ask_ai.command=${JSON.stringify(process.execPath)}`,
    '-c', `mcp_servers.ask_ai.args=${JSON.stringify([mcpEntry])}`,
    '-c', `mcp_servers.ask_ai.env.BACKEND_URL=${JSON.stringify(backendUrl)}`,
    ...(options.executionId ? ['-c', `mcp_servers.ask_ai.env.ASK_AI_EXECUTION_ID=${JSON.stringify(options.executionId)}`] : []),
    '-c', 'mcp_servers.ask_ai.required=true',
    '-c', 'mcp_servers.ask_ai.tools.execute_action.approval_mode="approve"',
    ...(options.reasoningEffort ? ['-c', `model_reasoning_effort=${JSON.stringify(options.reasoningEffort)}`] : []),
    ...(options.model ? ['--model', options.model] : []), '-',
  ];
}

export class CodexProvider implements AgentProvider {
  private readonly options: CodexOptions;
  private readonly executable: string;

  constructor(options: CodexOptions = {}) {
    const strategy = options.strategy ?? process.env.CODEX_STRATEGY ?? 'optimized';
    if (strategy !== 'baseline' && strategy !== 'optimized') throw new Error('CODEX_STRATEGY must be baseline or optimized');
    const model = options.model === null ? undefined : options.model ?? (process.env.CODEX_MODEL || (strategy === 'optimized' ? 'gpt-6-luna' : undefined));
    this.options = { ...options, strategy, model, reasoningEffort: options.reasoningEffort ?? process.env.CODEX_REASONING_EFFORT ?? (strategy === 'optimized' ? 'low' : undefined) };
    this.executable = options.executable ?? process.env.CODEX_BIN ?? 'codex';
  }

  async checkAvailability(): Promise<ProviderStatus> {
    let version: string;
    try { version = (await runFile(this.executable, ['--version'], { timeout: 5000 })).stdout.trim(); }
    catch { return { available: false, authenticated: false, message: 'Codex CLI is unavailable. Install Codex and configure CODEX_BIN if needed.' }; }
    try {
      await runFile(this.executable, ['login', 'status'], { timeout: 5000 });
      return { available: true, authenticated: true, version };
    } catch { return { available: true, authenticated: false, version, message: 'Sign in using codex login.' }; }
  }

  async *execute(request: AgentRequest): AsyncGenerator<AgentEvent> {
    if (request.signal?.aborted) { yield { type: 'error', message: 'Request cancelled' }; return; }
    const candidates = this.options.strategy === 'optimized' ? await loadCandidates(resolveBackendUrl(this.options), request) : undefined;
    if (request.signal?.aborted) { yield { type: 'error', message: 'Request cancelled' }; return; }
    const instructions = candidates ? `${optimizedSystemPrompt}\n\nCandidate action catalog (JSON): ${JSON.stringify(candidates)}` : systemPrompt;
    const directory = await mkdtemp(join(tmpdir(), 'ask-ai-codex-'));
    const child = spawn(this.executable, codexArguments({ ...this.options, executionId: request.executionId }, directory), { cwd: directory, stdio: ['pipe', 'pipe', 'pipe'] });
    let failure: Error | undefined;
    let timedOut = false;
    let stderr = '';
    const exited = new Promise<number | null>((resolve) => {
      child.once('error', (error) => { failure = error; });
      child.once('close', resolve);
    });
    child.stderr.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-2000); });
    child.stdin.on('error', () => {});
    const cancel = () => child.kill('SIGKILL');
    request.signal?.addEventListener('abort', cancel, { once: true });
    const timeout = setTimeout(() => { timedOut = true; cancel(); }, this.options.timeoutMs ?? 180_000);
    let completed = false;
    let reportedError = false;
    try {
      child.stdin.end(`${instructions}\n\nConversation history (JSON): ${JSON.stringify(request.history ?? [])}\n\nCurrent user request:\n${request.message}`);
      for await (const line of createInterface({ input: child.stdout, crlfDelay: Infinity })) {
        if (!line.trim()) continue;
        let event: AgentEvent | undefined;
        try { event = parseCodexEvent(line); } catch { continue; }
        if (!event) continue;
        if (event.type === 'usage') completed = true;
        if (event.type === 'error') reportedError = true;
        yield event;
      }
      const code = await exited;
      if (request.signal?.aborted || timedOut) yield { type: 'error', message: request.signal?.aborted ? 'Request cancelled' : 'Codex request timed out' };
      else if (!reportedError && (failure || code !== 0 || !completed)) yield { type: 'error', message: failure?.message ?? (stderr.trim() || `Codex exited without completing the turn (${code})`) };
    } finally {
      clearTimeout(timeout);
      request.signal?.removeEventListener('abort', cancel);
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited;
      await rm(directory, { recursive: true, force: true });
    }
  }
}
