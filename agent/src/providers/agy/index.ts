import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { loadCandidates } from '../../discovery/candidates.ts';
import { systemPrompt, optimizedSystemPrompt } from '../../prompts/system.ts';
import type { AgentProvider, AgentRequest, AgentEvent, ProviderStatus } from '../provider.interface.ts';

const run = promisify(execFile);
const entry = fileURLToPath(new URL('../../../../mcp/src/index.ts', import.meta.url));
const tools = ['search_actions','describe_action','execute_action','list_modules'];
type Options = {
  executable?: string;
  model?: string | null;
  strategy?: 'baseline' | 'optimized';
  backendUrl?: string;
  timeoutMs?: number;
};

export function* agyEvents(line: string): Generator<AgentEvent> {
  const frame = JSON.parse(line);
  if (frame.event === 'init' && frame.conversation_id) yield { type: 'session', id: frame.conversation_id };
  const step = frame.step_update;
  if (frame.event === 'step_update' && step?.step_type === 'tool') {
    const { ServerName, ToolName, Arguments } = step.tool_info?.parameters ?? {};
    if (ServerName !== 'ask_ai' || !tools.includes(ToolName)) return;
    const id = String(step.step_index);
    const call = { id, server: ServerName, tool: ToolName, arguments: Arguments };
    if (step.state === 'ACTIVE') yield { type: 'tool_started', ...call };
    if (['DONE','ERROR','CANCELLED'].includes(step.state)) {
      const failed = step.state !== 'DONE';
      const text = String(step.tool_info.output ?? '');
      yield { type: 'tool_completed', ...call, status: failed ? 'failed' : 'completed',
        result: { isError: failed, content: [{ type: 'text', text }] },
        ...(failed ? { error: text || 'Tool failed' } : {}) };
    }
  }
  if (frame.event !== 'result') return;
  const result = frame.result;
  if (result?.status !== 'SUCCESS' || !result.response?.trim()) {
    yield { type: 'error', message: result?.error || 'Antigravity returned no final response' };
    return;
  }
  yield { type: 'message', text: result.response };
  const usage = result.usage;
  if (usage) {
    const cachedInputTokens = usage.cache_read_tokens ?? 0;
    yield { type: 'usage', inputTokens: usage.input_tokens + cachedInputTokens,
      cachedInputTokens, outputTokens: usage.output_tokens };
  }
}

export class AgyProvider implements AgentProvider {
  readonly name = 'agy';
  private readonly options: Options;
  private readonly executable: string;

  constructor(options: Options = {}) {
    this.options = options;
    this.executable = options.executable ?? process.env.AGY_BIN ?? 'agy';
  }

  async checkAvailability(): Promise<ProviderStatus> {
    let version: string;
    try {
      version = (await run(this.executable, ['--version'], { timeout: 5000 })).stdout.trim();
    } catch {
      return { available: false, authenticated: false, message: 'Install Antigravity CLI or set AGY_BIN.' };
    }
    try {
      const { stdout } = await run(this.executable, ['usage'], { timeout: 20000 });
      if (/remaining|quota|%/i.test(stdout)) return { available: true, authenticated: true, version };
    } catch { /* The CLI also fails here when offline. */ }
    return { available: true, authenticated: false, version, message: 'Check agy usage and run agy login if needed.' };
  }

  async *execute(request: AgentRequest): AsyncGenerator<AgentEvent> {
    const url = this.options.backendUrl ?? process.env.BACKEND_URL ?? 'http://127.0.0.1:' + (process.env.BACKEND_PORT ?? 3000);
    const strategy = this.options.strategy ?? process.env.AGY_STRATEGY ?? 'optimized';
    const model = this.options.model === null ? undefined : this.options.model ?? (process.env.AGY_MODEL || undefined);
    const candidates = strategy === 'optimized' ? await loadCandidates(url, request) : undefined;
    if (request.signal?.aborted) { yield { type: 'error', message: 'Request cancelled' }; return; }
    const instructions = candidates ? optimizedSystemPrompt + '\nCandidate action catalog (JSON): ' + JSON.stringify(candidates) : systemPrompt;
    const content = [instructions, 'Use call_mcp_tool on ServerName ask_ai only. The tools are search_actions(query, limit), describe_action(identifier), execute_action(identifier, input).',
      'Conversation history (JSON): ' + JSON.stringify(request.history ?? []), 'Current user request:', request.message].join('\n\n');
    const directory = await mkdtemp(join(tmpdir(), 'ask-ai-agy-'));
    try {
      await mkdir(join(directory,'.agents'));
      const env = { BACKEND_URL: url, ASK_AI_EXECUTION_ID: request.executionId ?? '' };
      const server = { command: process.execPath, args: [entry], env };
      await writeFile(join(directory,'.agents','mcp_config.json'), JSON.stringify({mcpServers:{ask_ai:server}}), {mode:0o600});
      const settings = { permissions: { allow: tools.map(tool => 'mcp(ask_ai/' + tool + ')') } };
      const args = ['--no-server','--sandbox','--disable-slash-commands','--output-format','stream-json','--input-format','stream-json',
        '--settings',JSON.stringify(settings), ...(model ? ['--model',model] : [])];
      const child = spawn(this.executable, args, {cwd: directory, stdio: ['pipe','pipe','ignore']});
      const exited = new Promise<number|null>(resolve => {
        child.once('error', () => resolve(null));
        child.once('close', resolve);
      });
      const stop = () => child.kill('SIGKILL');
      const deadline = AbortSignal.timeout(this.options.timeoutMs ?? 180000);
      const signal = request.signal ? AbortSignal.any([request.signal,deadline]) : deadline;
      signal.addEventListener('abort', stop, {once:true});
      if (signal.aborted) stop();
      child.stdin.on('error', () => {});
      let answered = false;
      let failed = false;
      const started = new Set<string>();
      try {
        child.stdin.end(JSON.stringify({event:'user',message:{content}})+'\n');
        for await (const line of createInterface({input:child.stdout,crlfDelay:Infinity})) {
          if (!line.trim()) continue;
          for (const event of agyEvents(line)) {
            if (event.type === 'tool_started') {
              if (started.has(event.id)) continue;
              started.add(event.id);
            }
            if (event.type === 'message') answered = true;
            if (event.type === 'error') failed = true;
            yield event;
          }
        }
        const code = await exited;
        if (!failed && (code !== 0 || !answered || signal.aborted)) {
          yield { type: 'error', message: request.signal?.aborted ? 'Request cancelled' : deadline.aborted ? 'Antigravity timed out' : 'Antigravity CLI did not complete the turn' };
        }
      } finally {
        signal.removeEventListener('abort', stop);
        if (child.exitCode === null && !child.signalCode) stop();
        await exited;
      }
    } finally {
      await rm(directory,{recursive:true,force:true});
    }
  }
}
