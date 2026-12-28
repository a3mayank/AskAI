import { AgyProvider } from '../agent/src/providers/agy/index.ts';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import { createApp } from '../backend/src/app.ts';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import { CodexProvider } from '../agent/src/providers/codex/index.ts';
import type { AgentEvent } from '../agent/src/providers/provider.interface.ts';

const targets = { improvementPercent: 30, directCompletionMs: 15000, taskSuccessPercent: 100 };
const scenarios = [
  { id: 'direct-search', prompt: 'Find Sarah Morgan and tell me her email address.', expected: 'sarah@example.test' },
  { id: 'search-then-update', prompt: 'Change Sarah Morgan’s phone number to +15550101999.', expected: '+15550101999' },
];
type Done = { type: 'done'; failed: boolean; durationMs: number; firstUsefulResponseMs: number | null };
type Event = AgentEvent | Done | { type: 'conversation'; conversationId: string };
const results: { strategy: string; scenario: string; passed: boolean; durationMs: number; firstUsefulResponseMs: number | null; toolCalls: number; usage?: Extract<AgentEvent, { type: 'usage' }>; error?: string; events: Event[] }[] = [];
const runtime = process.env.AGENT_PROVIDER ?? 'agy';
if (runtime !== 'agy' && runtime !== 'codex') throw new Error('Unknown provider');
const agy = runtime === 'agy';
const model = (agy ? process.env.AGY_MODEL : process.env.CODEX_MODEL) || null;
const optimizedOnly = process.argv.includes('--optimized-only');
if (optimizedOnly && !model) throw new Error('Choose an explicit model for the model comparison');
const artifact = new URL((optimizedOnly ? '../artifacts/benchmark-reports/contacts-latency-fast.json' : '../artifacts/benchmark-reports/contacts-latency.json').replace('contacts-latency', agy ? 'agy-contacts-latency' : 'contacts-latency'), import.meta.url);
await mkdir(new URL('.', artifact), { recursive: true });
console.log('Targets:', targets);
const strategies = optimizedOnly ? ['optimized'] as const : ['baseline', 'optimized'] as const;
for (const strategy of strategies) {
  for (const scenario of scenarios) {
    const { directory, db } = await testDatabase();
    const provider = agy ? new AgyProvider({ strategy, model }) : new CodexProvider({ strategy, model });
    const app = createApp({ db, provider });
    const events: Event[] = [];
    let error: string | undefined;
    const start = performance.now();
    console.log(`Running ${strategy}/${scenario.id}`);
    try {
      await db.contact.create({ data: { id: 'benchmark-sarah', firstName: 'Sarah', lastName: 'Morgan', email: 'sarah@example.test', phone: null } });
      process.env.BACKEND_URL = await app.listen({ host: '127.0.0.1', port: 0 });
      const response = await fetch(`${process.env.BACKEND_URL}/chat`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: scenario.prompt }), signal: AbortSignal.timeout(180_000) });
      assert.equal(response.status, 200);
      const chunks = (await response.text()).trim().split('\n\n');
      for (const chunk of chunks) events.push(JSON.parse(chunk.slice(6)));
      const done = events.at(-1);
      assert.ok(done?.type === 'done' && !done.failed, 'Provider execution failed');
      const answer = events.filter((event): event is Extract<AgentEvent, { type: 'message' }> => event.type === 'message').at(-1)?.text ?? '';
      assert.ok(answer.includes(scenario.expected) || (scenario.id === 'search-then-update' && answer.replace(/\D/g, '').includes('15550101999')), 'Incorrect final answer');
      assert.ok(events.some((event) => event.type === 'tool_completed' && event.tool === 'execute_action' && event.status === 'completed'), 'No successful business execution');
      const contact = await db.contact.findUniqueOrThrow({ where: { id: 'benchmark-sarah' } });
      assert.equal(contact.phone, scenario.id === 'search-then-update' ? scenario.expected : null);
    } catch (failure) { error = failure instanceof Error ? failure.message : String(failure); }
    finally { await app.close(); await rm(directory, { recursive: true, force: true }); }
    const done = events.find((event): event is Done => event.type === 'done');
    const result = { strategy, scenario: scenario.id, passed: !error, durationMs: done?.durationMs ?? Math.round(performance.now() - start), firstUsefulResponseMs: done?.firstUsefulResponseMs ?? null, toolCalls: events.filter((event) => event.type === 'tool_completed').length, usage: events.find((event): event is Extract<AgentEvent, { type: 'usage' }> => event.type === 'usage'), error, events };
    results.push(result);
    console.log(`${result.passed ? 'PASS' : 'FAIL'} ${result.durationMs}ms, ${result.toolCalls} tool calls${error ? `: ${error}` : ''}`);
    await writeFile(artifact, JSON.stringify({ targets, provider: runtime, model: model ?? 'CLI default', reasoningEffort: agy ? 'CLI default' : { baseline: process.env.CODEX_REASONING_EFFORT ?? 'CLI default', optimized: process.env.CODEX_REASONING_EFFORT ?? 'low' }, results }, null, 2) + '\n');
  }
}
if (results.some((result) => !result.passed)) process.exitCode = 1;
