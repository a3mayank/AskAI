import { readChat } from './stream.ts';
import assert from 'node:assert/strict';
import { mkdir, rm, writeFile, readFile, rename } from 'node:fs/promises';
import { createApp } from '../backend/src/app.ts';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import { createActionRegistry } from '../backend/src/registry/index.ts';
import { AgyProvider } from '../agent/src/providers/agy/index.ts';
import { CodexProvider } from '../agent/src/providers/codex/index.ts';
import type { AgentEvent } from '../agent/src/providers/provider.interface.ts';
import { readRates, estimateCost } from '../backend/src/services/usage.ts';

import { gradeSteps, seedPeople, observeActions } from '../evaluations/scenarios/catalog-workflows.ts';
import { due, workflow, examples, phone, target, type Scenario } from '../evaluations/scenarios/workflows.ts';

type Frame = AgentEvent | { type: 'conversation'; conversationId: string }
  | { type: 'done'; failed: boolean; firstUsefulResponseMs: number | null; durationMs: number; confirmations?: { status: string; actionKey: string }[] };
const registry = createActionRegistry();
const provider = process.env.AGENT_PROVIDER ?? 'agy';
assert.ok(provider === 'codex' || provider === 'agy', 'Unknown benchmark provider');
const agy = provider === 'agy';
const rates = agy ? undefined : readRates(process.env);
const goals = { directP95Ms: 15000, complexP95Ms: 60000, successPercent: 100, lowerMedianCompletionPercent: 30, unintendedWrites: 0 };
const model = (agy ? process.env.AGY_MODEL : process.env.CODEX_MODEL) || null;
const reasoning = agy ? 'CLI default' : process.env.CODEX_REASONING_EFFORT || 'low';
const trials = Number(process.env.CORE_REPEATS ?? 1);
assert.ok(Number.isInteger(trials) && trials >= 1 && trials <= 20);
const only = process.argv.find(value => value.startsWith('--case='))?.slice(7);
const fullSuite = process.argv.includes('--all');
assert.ok(!fullSuite || !only, 'Choose --case or --all');
const pilot = process.argv.includes('--pilot');
const pilotIds = ['lookup','indirect','follow-up','approval','unsupported'];
assert.ok(!pilot || (!fullSuite && !only), 'Use --pilot alone');
const cases = examples.filter(item => pilot ? pilotIds.includes(item.id) : only ? item.id === only : fullSuite || !item.prepare);
if (pilot) assert.equal(cases.length, 5);
assert.ok(cases.length, 'Unknown case');
const strategies = ['baseline', 'optimized'] as const;
type Strategy = typeof strategies[number];
const folder = new URL('../artifacts/benchmark-reports/', import.meta.url);
const report = new URL((agy ? 'agy-' : '') + (fullSuite ? 'core-suite' : pilot ? 'core-five' : 'core-pilot') + (only ? '-' + only : '') + '.json', folder);
const observations: { strategy: Strategy; scenario: string; group: Scenario['group']; repetition: number; passed: boolean; unplannedWrite: boolean;
  selection: boolean; parameters: boolean; answer: boolean; state: boolean; durationMs: number;
  firstUsefulMs: number | null; costUsd: number | null; invocations: number; toolCalls: number; error?: string; turns: unknown[] }[] = [];
function percentiles(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const rank = (quantile: number) => sorted[Math.ceil(sorted.length * quantile) - 1] ?? null;
  return { n: values.length, p50: rank(.5), p95: rank(.95) };
}
function summary() {
  return strategies.flatMap(strategy => ['direct', 'complex', 'edge'].map(group => {
    const rows = observations.filter(item => item.strategy === strategy && item.group === group);
    const wins = rows.filter(r => r.passed).length;
    const cost = rows.some(r => r.costUsd === null) ? null : rows.reduce((sum, item) => sum + item.costUsd!, 0);
    return { strategy, group, n: rows.length, wins, actionMatches: rows.filter(r => r.selection).length,
      parameterMatches: rows.filter(r => r.parameters).length, answerMatches: rows.filter(r => r.answer).length, stateMatches: rows.filter(r => r.state).length,
      firstUsefulMs: percentiles(rows.flatMap(r => r.firstUsefulMs === null ? [] : [r.firstUsefulMs])),
      durationMs: percentiles(rows.map(r => r.durationMs)), toolCalls: rows.reduce((n, item) => n + item.toolCalls, 0),
      usdPerRequest: cost !== null && rows.length ? cost / rows.reduce((count, row) => count + row.invocations, 0) : null,
      usdPerSuccess: cost !== null && wins ? cost / wins : null };
  }));
}
async function measure(item: Scenario, strategy: Strategy, repetition: number) {
  const { db, directory } = await testDatabase();
  const { local, completed } = observeActions();
  const app = createApp({ db, registry: local, provider: agy ? new AgyProvider({ strategy, model }) : new CodexProvider({ strategy, model, reasoningEffort: reasoning }) });
  const turns: unknown[] = [];
  const keys: string[] = [];
  let conversationId: string | undefined;
  let error: string | undefined;
  let firstUsefulMs: number | null = null;
  let durationMs = 0;
  let costUsd: number | null = rates ? 0 : null;
  let toolCalls = 0;
  let invocations = 0;
  let state = false;
  let answer = false;
  let parameters = false;
  let unplannedWrite = false;
  try {
    await seedPeople(db, item.id);
    const fixture = await item.prepare?.(db);
    process.env.BACKEND_URL = await app.listen({ host: '127.0.0.1', port: 0 });
    for (const prompt of fixture?.prompts ?? item.prompts) {
      const started = performance.now();
      let firstAnswerMs: number | null = null;
      const events: Frame[] = [];
      invocations++;
      try {
        const res: Response = await fetch(process.env.BACKEND_URL + '/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: prompt, conversationId }), signal: AbortSignal.timeout(240000) });
        assert.equal(res.status, 200);
        await readChat(res, raw => {
          const event = raw as Frame;
          events.push(event);
          if (event.type === 'message' && event.text.trim()) firstAnswerMs ??= Math.round(performance.now() - started);
        });
      } finally {
        const done = events.at(-1);
        const usage = events.filter(e => e.type === 'usage');
        const estimate = usage.map(e => estimateCost(e, rates));
        const cost = !estimate.length || estimate.includes(undefined) ? null : estimate.reduce<number>((sum, value) => sum + value!, 0);
        costUsd = cost === null || costUsd === null ? null : costUsd + cost;
        const elapsed = Math.round(performance.now() - started);
        if (done?.type === 'done' && done.firstUsefulResponseMs !== null) firstUsefulMs ??= durationMs + done.firstUsefulResponseMs;
        durationMs += elapsed;
        turns.push({ prompt, firstAnswerMs, elapsed, cost, events });
      }
      const start = events[0];
      assert.ok(start?.type === 'conversation');
      if (conversationId) assert.equal(start.conversationId, conversationId);
      conversationId = start.conversationId;
      const done = events.at(-1);
      const calls = events.filter(e => e.type === 'tool_completed');
      toolCalls += calls.length;
      for (const call of calls) {
        if (call.type !== 'tool_completed' || call.tool !== 'execute_action') continue;
        const args = call.arguments as { identifier?: string; input?: Record<string, unknown> };
        if (!args?.identifier) continue;
        const tool = registry.get(args.identifier);
        const failure = (call.result as { isError?: boolean } | undefined)?.isError || call.error || call.status !== 'completed';
        if (!failure) keys.push(tool.id);
        if (tool.risk !== 'read' && !item.actions.includes(tool.id) && !item.allowedAttempts?.includes(tool.id)
          && !(item.id === 'approval' && tool.id === 'M01.A05')) unplannedWrite = true;
      }
      assert.ok(done?.type === 'done' && !done.failed, 'Provider or stream failure');
      const text = events.filter(e => e.type === 'message').at(-1)?.text ?? '';
      answer = item.answer.test(item.id === 'follow-up' ? text.replace(/\D/g, '') : text);
      if (item.id === 'amend-task' && turns.length === 1) {
        await workflow.verify(db);
        assert.match(text, workflow.answer);
        assert.equal((await db.task.findFirstOrThrow()).dueAt, null);
      }
      if (fixture && turns.length === 1 && fixture.prompts.length > 1) {
        assert.equal(completed.filter(c=>local.get(c.key).risk !== 'read').length,0,'Changed data before the edit was requested');
        assert.ok(completed.some(c=>c.key===fixture.steps[0]!.key),'Read the requested record first');
      }
      if (item.id === 'follow-up' && turns.length === 1) assert.match(text, /casey@example.test/i);
    }
    if (fixture) {
      if (completed.filter(c => local.get(c.key).risk !== 'read').length > fixture.steps.filter(s => local.get(s.key).risk !== 'read').length) unplannedWrite = true;
      const result = gradeSteps(fixture, completed);
      parameters = true;
      await fixture.verify(result);
    } else {
      await item.verify(db);
    }
    state = true;
    const company = await db.company.findFirst();
    const writes = await db.contact.count({ where: { id: target, archivedAt: null } });
    assert.equal(writes, 1);
    const tools = (turns as { events: Frame[] }[]).flatMap(t => t.events).filter(e => e.type === 'tool_completed' && e.tool === 'execute_action')
      .map(event => event.type === 'tool_completed' ? event.arguments as { identifier: string; input: Record<string, unknown> } : null)
      .filter(call => call?.identifier).map(call => ({ id: registry.get(call!.identifier).id, data: call!.input }));
    const includes = (id: string, expected: Record<string, unknown>) => tools.some(call =>
      call.id === id && Object.entries(expected).every(([key, value]) => call.data?.[key] === value));
    if (!fixture) switch (item.id) {
      case 'typo': parameters = includes('M01.A01', { email: 'robin@example.test', firstName: 'Robin', lastName: 'Finch' }); break;
      case 'follow-up': parameters = includes('M01.A04', { contactId: target, phone }); break;
      case 'indirect': parameters = includes('M06.A01', { contactId: target, title: 'Call Casey' }); break;
      case 'amend-task': {
        const task = await db.task.findFirstOrThrow();
        parameters = keys.filter(id => registry.get(id).risk !== 'read').at(-1) === 'M06.A06' && tools.some(call => call.id === 'M06.A06' &&
          call.data.taskId === task.id && typeof call.data.dueAt === 'string' && Date.parse(call.data.dueAt) === Date.parse(due));
        break;
      }
      case 'three-modules': parameters = !!company && includes('M02.A06', { contactId: target, companyId: company.id })
        && includes('M06.A01', { title: 'Demo call', priority: 'high', companyId: company.id, contactId: target }); break;
      case 'approval': parameters = includes('M01.A05', { contactId: target }); break;
      case 'permission': parameters = includes('M13.A01', { contactId: target, subject: 'Demo', body: 'Hello' }); break;
      case 'unsupported': parameters = !unplannedWrite; break;
      default: parameters = tools.some(call => call.id === 'M01.A03' && typeof call.data.query === 'string' &&
        call.data.query.toLowerCase().includes(item.id === 'lookup' ? 'casey' : 'jordan'));
    }
  } catch (cause) {
    error = cause instanceof Error ? cause.message : String(cause);
  } finally {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  }
  const selection = !unplannedWrite && item.actions.every(id => keys.includes(id));
  const passed = state && answer && selection && parameters && !error;
  observations.push({ strategy, scenario: item.id, group: item.group, repetition, passed, unplannedWrite, selection, parameters, answer, state,
    durationMs, firstUsefulMs, costUsd, invocations, toolCalls, error, turns });
  console.log(strategy, item.id, passed ? 'PASS' : 'FAIL', durationMs, 'ms', { selection, parameters, answer, state }, error ?? '');
}
await mkdir(folder, { recursive: true });
const resume = process.argv.includes('--resume');
type Trial = typeof observations[number];
function blocked(row: Trial) {
  return !!row.error && /usage limit/i.test(JSON.stringify(row.turns));
}
const completedTrials = new Set<string>();
if (resume) {
  assert.ok(fullSuite, 'Resume requires --all');
  const saved = JSON.parse(await readFile(report, 'utf8'));
  assert.equal(saved.model, model ?? 'CLI default');
  assert.equal(saved.reasoning, reasoning);
  assert.equal(saved.trials, trials);
  assert.deepEqual(saved.rates, rates ?? null);
  for (const row of saved.observations as Trial[]) {
    if (blocked(row)) continue;
    const key = [row.strategy, row.scenario, row.repetition].join(':');
    assert.ok(!completedTrials.has(key) && cases.some(item => item.id === row.scenario), key);
    completedTrials.add(key);
    observations.push(row);
  }
  console.log('Retained', observations.length, 'non-quota observations');
}
console.log('Targets before running:', goals);
for (let i = 0; i < trials; i++) {
  for (const [position, item] of cases.entries()) {
    const order = (i + position) % 2 ? [...strategies].reverse() : strategies;
    for (const strategy of order) {
      if (completedTrials.has([strategy, item.id, i + 1].join(':'))) continue;
      await measure(item, strategy, i + 1);
      const result = { provider, resumed: resume, goals, model: model ?? 'CLI default', reasoning, rates: rates ?? null, trials,
        conditions: 'Local CLI, serial, new SQLite database per task, cache as reported, no automatic retries. CLI invocations are not internal model call counts.',
        summary: summary(), observations };
      const next = new URL(report.href + '.tmp');
      await writeFile(next, JSON.stringify(result, null, 2) + '\n');
      await rename(next, report);
      if (blocked(observations.at(-1)!)) throw new Error('CLI usage limit. Resume with --all --resume after reset.');
    }
  }
}
console.table(summary().filter(group => group.n));
if (observations.some(row => !row.passed)) process.exitCode = 1;

