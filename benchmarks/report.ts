import { readFile, readdir, writeFile } from 'node:fs/promises';
import { estimateCost, readRates, type Usage } from '../backend/src/services/usage.ts';

type Trial = {
  strategy: string; scenario: string; group: string; passed: boolean; selection: boolean; parameters: boolean;
  answer: boolean; state: boolean; durationMs: number; firstUsefulMs: number | null;
  turns: { firstAnswerMs?: number | null; events: (Usage & { type: string })[] }[];
};
const directory = new URL('../artifacts/benchmark-reports/', import.meta.url);
const provider = process.env.AGENT_PROVIDER ?? 'agy';
if (provider !== 'agy' && provider !== 'codex') throw new Error('Unsupported report provider');
const agy = provider === 'agy';
const prefix = agy ? 'agy-' : '';
const rates = agy ? undefined : readRates(process.env);
const lines = ['# Ask AI benchmark evidence · ' + (agy ? 'Antigravity' : 'Codex'), '',
  'Local signed-in CLI, serial execution, isolated SQLite fixtures. Baseline uses tool discovery. Optimized supplies likely action schemas up front. Strategies alternate order. Repetitions share provider cache conditions. The recorded CLI default may vary across installations.',
  '', 'Targets set before measurement were 100% task success, zero unintended writes, 30% lower median completion, direct p95 ≤15 s and complex p95 ≤60 s.',
  '', 'Times in milliseconds use nearest rank. First action is the first successful business tool event at the server. Missing observations are excluded from that column. Completion sums turn durations excluding human pauses. Small samples make p95 exploratory.',
  '', '| Case | Strategy | Passed | Selection / parameters / answer / state hits | First action p50 / p95 (n) | First answer per turn p50 / p95 (n) | Completion p50 / p95 | Input / cached / output | Requests | USD/request | USD/success |',
  '|---|---|---|---|---|---|---|---|---|---|---|'];
if (!agy) lines.splice(2, 0, '[Full 100-workflow comparison, targets, costs and all 32 failed trials](benchmark-audit.md). The tables here cover the earlier pilots.', '');
const notes: string[] = [];
const sensitivity: string[] = [];
function latency(values: number[]) {
  values.sort((a,b) => a-b);
  return values.length ? values[Math.ceil(values.length / 2)-1] + ' / ' + values[Math.ceil(values.length*.95)-1] : '—';
}
for (const file of (await readdir(directory)).filter(name => name.startsWith(prefix + 'core-') && /^(?:agy-)?core-(?:pilot|suite|five).*\.json$/.test(name)).sort()) {
  const data = JSON.parse(await readFile(new URL(file, directory), 'utf8'));
  if (file === 'core-suite.json' && data.observations.length === 200) continue;
  const rows: Trial[] = data.observations;
  const ids = new Set(rows.map(row => row.scenario));
  for (const id of ids) {
    const trace = file.slice(prefix.length);
    if (!['core-pilot-' + id + '.json','core-pilot.json','core-suite.json','core-five.json'].includes(trace)) continue;
    const label = trace === 'core-suite.json' ? 'full suite' : trace === 'core-five.json' ? 'five-case pilot' : 'pilot';
    const sample = rows.filter(row => row.scenario === id);
    notes.push('[' + label + ' ' + id + '](../artifacts/benchmark-reports/' + file + ') · ' + data.model + ', ' + data.reasoning);
    for (const strategy of ['baseline', 'optimized']) {
      const group = sample.filter(row => row.strategy === strategy);
      if (!group.length) continue;
      const wins = group.filter(row => row.passed).length;
      const turns = group.flatMap(row => row.turns);
      const usage = turns.flatMap(turn => turn.events.filter(event => event.type === 'usage'));
      const complete = turns.length && turns.every(turn => turn.events.some(event => event.type === 'usage'));
      const costs = usage.map(event => estimateCost(event, rates ?? data.rates ?? undefined));
      const total = complete && costs.every(cost => cost !== undefined) ? costs.reduce<number>((sum, cost) => sum + cost!, 0) : null;
      const unit = (n: number) => total === null || !n ? 'unknown' : (total / n).toFixed(6);
      const tokens = (['inputTokens', 'cachedInputTokens', 'outputTokens'] as const).map(key => usage.reduce((sum, u) => sum + u[key], 0));
      if (complete) {
        const illustrative = (tokens[0] - tokens[1] + tokens[1] * 0.10 + tokens[2] * 4) / 1_000_000;
        sensitivity.push('| ' + [label + ' ' + id, strategy, (illustrative / turns.length).toFixed(6),
          wins ? (illustrative / wins).toFixed(6) : '—'].join(' | ') + ' |');
      }
      const hits = (['selection', 'parameters', 'answer', 'state'] as const).map(key => group.filter(row => row[key]).length);
      const first = group.flatMap(row => row.firstUsefulMs === null ? [] : [row.firstUsefulMs]);
      const answers = turns.flatMap(turn => turn.firstAnswerMs == null ? [] : [turn.firstAnswerMs]);
      lines.push('| ' + [label + ' ' + id + ' (' + group[0].group + ')', strategy, wins + '/' + group.length, hits.join(' / '),
        latency(first) + ' (' + first.length + ')', latency(answers) + ' (' + answers.length + ')', latency(group.map(row => row.durationMs)), tokens.join(' / '), turns.length, unit(turns.length), unit(wins)].join(' | ') + ' |');
    }
  }
}
if (!notes.length) throw new Error('Run the core benchmark first');
lines.push('', '## Illustrative cost sensitivity', '',
  'For comparison only, assume USD 1 per million uncached input, 0.10 cached and 4 output. These are hypothetical weights chosen to show cache sensitivity. They do not represent a provider quote, account charge or the price of the CLI default model. Use documented model rates for submission.',
  '', '| Case | Strategy | Example USD/request | Example USD/success |', '|---|---|---|---|', ...sensitivity,
  '', '## Evidence and accounting', '', ...notes.map(note => '- ' + note), '',
  'Rates per million tokens (USD): ' + (rates ? JSON.stringify(rates) : 'see individual trace rates. Missing prices yield unknown cost.'),
  'Cached tokens are included in input. Charge the uncached remainder, cached tokens and output separately. Divide total spend including unsuccessful attempts by submitted turns or successful tasks. CLI turns can contain several tool calls. Internal model calls and hidden retries are unavailable. The harness performs no automatic retries.',
  '', 'Run bun run report:core to regenerate. Compare rows within one trace. A suite and a pilot may overlap. Check failed observations and their events before interpreting aggregate scores.');
await writeFile(new URL('../docs/' + prefix + 'benchmark-results.md', import.meta.url), lines.join('\n') + '\n');
