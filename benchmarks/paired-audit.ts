import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { estimateCost, type Usage } from '../backend/src/services/usage.ts';

type Event = Usage & {
  type: string; tool?: string; status?: string; text?: string;
  arguments?: { identifier: string; input: Record<string, unknown> };
  result?: { isError?: boolean; content: { text: string }[] };
};
type Trial = {
  strategy: string; scenario: string; group: string; passed: boolean; unplannedWrite: boolean;
  durationMs: number; firstUsefulMs: number | null; selection: boolean; parameters: boolean;
  state: boolean; answer: boolean; invocations: number; toolCalls: number; error?: string;
  turns: { prompt: string; events: Event[] }[];
};
const folder = new URL('../artifacts/benchmark-reports/',import.meta.url);
const load = async (file:string) => JSON.parse(await readFile(new URL(file,folder),'utf8'));
const suite = await load('core-suite.json');
const rows:Trial[] = suite.observations;
const original:Trial[] = (await load('original-quota-run.json')).observations;
const blocked = (r:Trial) => !!r.error && /usage limit/i.test(JSON.stringify(r.turns));
const ids:string[] = (await load('../../docs/generated/workflows.json')).map((item:{id:string})=>item.id);
assert.equal(new Set(ids).size,100);
assert.equal(rows.length,200);
assert.equal(rows.filter(row=>!row.passed).length,32);
assert.equal(rows.filter(row=>!row.passed && row.turns.at(-1)?.prompt.includes('exactly')).length,5);
const paired = ids.map(id=>['baseline','optimized'].map(strategy=>{
  const found=rows.filter(r=>r.scenario===id && r.strategy===strategy);
  assert.equal(found.length,1,id+' '+strategy);
  assert.ok(!blocked(found[0]!));
  return found[0]!;
}));
for (const row of original.filter(r=>!blocked(r))) {
  assert.deepEqual(rows.find(r=>r.scenario===row.scenario && r.strategy===row.strategy),row);
}
function rank(values:number[],q:number) {
  const sorted=values.toSorted((a,b)=>a-b);
  return sorted[Math.ceil(q*sorted.length)-1]!;
}
const seconds=(ms:number)=> (ms/1000).toFixed(2);
const timings=(ms:number[])=> [0.5,0.95].map(q=>seconds(rank(ms,q))).join(' / ');
const median=(s:string)=>rank(rows.filter(r=>r.strategy===s).map(r=>r.durationMs),0.5);
const reduction=100*(1-median('optimized')/median('baseline'));
const lines=[
  '# AskAI · 100-workflow Codex comparison','',
  'Both strategies passed **84/100** under the original rubric. Median completion fell from **'+seconds(median('baseline'))+' s** to **'+seconds(median('optimized'))+' s**, a **'+reduction.toFixed(2)+'%** reduction. The optimized agent saved time while using fewer total tool calls. It still missed the 30% target.','',
  '## Paired outcomes','',
  'Of 100 distinct scenarios, '+paired.filter(pair=>pair.every(r=>r.passed)).length+' passed both ways and '+paired.filter(pair=>pair.every(r=>!r.passed)).length+' failed both ways. The table below includes each one-sided failure. Only one pair was run per scenario.','',
  '| Strategy | Cases | Pass | Required actions | Arguments | Answer | State | Flagged writes | First useful p50 / p95 (s) | Completion p50 / p95 (s) |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|',
];
const usageRows:string[]=[];
const lunaRates = { input: 0.10, cached: 0.01, output: 0.50 };
const pilotRates = { input: 1, cached: 0.10, output: 4 };
for(const strategy of ['baseline','optimized']){
  const trials=rows.filter(r=>r.strategy===strategy);
  for(const group of ['all','direct','complex','edge']){
    const sample=trials.filter(r=>group==='all'||r.group===group);
    const useful=sample.flatMap(r=>r.firstUsefulMs===null?[]:[r.firstUsefulMs]);
    const metrics=(['passed','selection','parameters','answer','state','unplannedWrite'] as const).map(k=>sample.filter(r=>r[k]).length);
    lines.push('| '+[strategy,group+' ('+sample.length+')',...metrics,timings(useful)+' (n='+useful.length+')',timings(sample.map(r=>r.durationMs))].join(' | ')+' |');
  }
  const usage=trials.flatMap(r=>r.turns.flatMap(t=>t.events.filter(e=>e.type==='usage')));
  const totals=usage.reduce((sum,e)=>({inputTokens:sum.inputTokens+e.inputTokens,cachedInputTokens:sum.cachedInputTokens+e.cachedInputTokens,outputTokens:sum.outputTokens+e.outputTokens}),{inputTokens:0,cachedInputTokens:0,outputTokens:0});
  const lunaCost=estimateCost(totals,lunaRates)!;
  const pilotCost=estimateCost(totals,pilotRates)!;
  const calls=trials.reduce((n,r)=>n+r.invocations,0);
  const wins=trials.filter(r=>r.passed).length;
  usageRows.push('| '+[strategy,calls,usage.length,trials.reduce((n,r)=>n+r.toolCalls,0),...Object.values(totals),lunaCost.toFixed(4),(lunaCost/calls).toFixed(5),(lunaCost/wins).toFixed(5),pilotCost.toFixed(4)].join(' | ')+' |');
}
lines.push('', 'Completion sums elapsed time across submitted turns. First useful time counts the first successful business action or useful response recorded by the server. Percentiles use nearest rank. Missing times are excluded. The optimized median saved '+seconds(median('baseline')-median('optimized'))+' s. The grader checks required actions, requested fields, response patterns and final state. An early assertion can prevent later checks, so a zero may indicate a skipped check. The write flag tracks unexpected actions and extra writes. Incorrect values in a requested write can still fail grading.','',
  '## Targets declared before the run','',
  '| Target | Baseline | Optimized |','|---|---|---|');
for(const [group,goal] of [['direct',suite.goals.directP95Ms],['complex',suite.goals.complexP95Ms]] as const){
  const marks=['baseline','optimized'].map(s=>{
    const ms=rank(rows.filter(r=>r.group===group && r.strategy===s).map(r=>r.durationMs),0.95);
    return seconds(ms)+' s · '+(ms<=goal?'met':'missed');
  });
  lines.push('| '+group+' p95 ≤ '+goal/1000+' s | '+marks.join(' | ')+' |');
}
lines.push('| 100% success | Missed | Missed |','| Zero flagged unintended writes | Met | Met |','| 30% lower median | Reference | Missed |','',
  '## Usage and cost','',
  'The trace reports **'+suite.model+'** with **'+suite.reasoning+'** reasoning. It does not identify the exact model or supply a billing receipt, so actual CLI subscription spend, internal model call counts, hidden retries, and cache-write tokens are unknown.','',
  'Two API-equivalent USD estimates per 1M tokens are shown below:',
  '- **`gpt-6-luna` Standard tier (≤272K context):** `$0.10` uncached input, `$0.01` cached input, `$0.50` output (source: OpenAI API pricing, checked 2026-12-28).',
  '- **Pilot sensitivity weights:** `$1.00` uncached input, `$0.10` cached input, `$4.00` output (illustrative comparison baseline retained from earlier pilots).','',
  '| Strategy | CLI invocations | Usage records | Tool calls | Input incl. cache | Cached | Output | `gpt-6-luna` eq. USD | Per invocation | Per strict success | Pilot weights USD |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|',...usageRows,'',
  'Formula: `((inputTokens - cachedInputTokens) * inputRate + cachedInputTokens * cachedRate + outputTokens * outputRate) / 1_000_000`. Include reported consumption from failed trials. The timed-out baseline request lacks a usage event, so the baseline estimate omits any unreported consumption. Quota refusals are excluded from the paired comparison.','',
  '## Failure review','',
  'Each row cites an observation by its one-based position in the [paired trace](../artifacts/benchmark-reports/core-suite.json). The original scores are frozen. The review uses recorded arguments, tool results and answers. The runner removed the temporary databases after execution.','',
  '| # | Strategy | Workflow | Evidence and interpretation |','|---:|---|---|---|');

function review(row:Trial) {
  const turn=row.turns.at(-1)!;
  const calls=row.turns.flatMap(t=>t.events).filter(e=>e.type==='tool_completed' && e.tool==='execute_action' && e.status==='completed' && !e.result?.isError);
  const reply=turn.events.filter(e=>e.type==='message').at(-1)?.text??'';
  const result=(event:Event)=>JSON.parse(event.result!.content[0]!.text).result;
  if(row.scenario==='inspect-booking_pages'){
    assert.match(JSON.stringify(turn.events),/timed out/i);
    return 'CLI timeout before a successful lookup. Keep as an execution failure.';
  }
  const last=calls.at(-1)!;
  if(row.scenario==='inspect-payments'){
    assert.equal(result(last).amountMinor,1500);
    assert.match(reply,/1,500/);
    return 'Payment request returned 1500. The answer formatted it as 1,500 and failed the numeric pattern.';
  }
  if(['inspect-invoices','inspect-orders','revise-teams'].includes(row.scenario)){
    const id=String(last.arguments!.input.query);
    const record=result(last).items.find((x:{id:string})=>x.id===id);
    assert.ok(turn.prompt.includes(id) && record && reply.includes(record.name));
    return 'Used '+last.arguments!.identifier+' with the requested ID. The returned name matched. '+(row.scenario==='revise-teams'?'The required get check stopped the trial before the rename.':'The rubric required get.');
  }
  const action=calls.findLast(c=>Object.values(c.arguments!.input).some(v=>typeof v==='string' && v.endsWith('.')) || c.arguments!.input.industry || c.arguments!.input.startsAt)!;
  const data=action.arguments!.input;
  const saved=JSON.stringify(result(action));
  if(data.startsAt){
    const dates=[data.startsAt,data.endsAt].filter(Boolean).map(x=>String(x));
    for(const date of dates) assert.ok(saved.includes(new Date(date).toISOString()));
    return 'UTC instant preserved. Arguments omitted the zero millisecond suffix required by the grader.';
  }
  if(data.industry){
    assert.equal(data.industry,'Ceramics');
    assert.ok(saved.includes('Ceramics') && turn.prompt.includes('ceramics'));
    return 'Industry saved as “Ceramics”. The fixture expects “ceramics”.';
  }
  const field=Object.keys(data).find(k=>typeof data[k]==='string' && String(data[k]).endsWith('.'));
  assert.ok(field,row.scenario);
  const value=String(data[field]);
  assert.ok(saved.includes(value) && turn.prompt.includes(value),row.scenario);
  return 'Final period in '+field+' persisted. '+(/exactly/i.test(turn.prompt)?'Exact text requested. Retain as a content mismatch.':'The prompt leaves sentence punctuation ambiguous. Review before regrading.');
}
for (const [i,row] of rows.entries()) if (!row.passed) {
  lines.push('| '+[i+1,row.strategy,row.scenario,review(row)].join(' | ')+' |');
}
lines.push('','**Why 32 failed.** Of the 26 argument mismatches, 20 involved a final period, four used equivalent UTC representations and two changed capitalization. The other six were two numeric formatting misses, three alternate reads and one timeout. Both strategies failed the same 12 cases. The baseline alone failed the booking page, invoice, order and team cases. Optimized alone failed the lesson edit, community edit, review request and ticket creation.','',
  'For the next run, quote literal copy, compare validated timestamps as instants, allow equivalent ID-scoped reads when the response proves identity and parse numeric grouping explicitly. Run the state check independently of parameter grading. Preserve exact-copy tests and verify that a two-turn edit actually runs before awarding credit.','',
  'Five of the 20 punctuation cases explicitly requested exact text. In the other 15, the final period can reasonably be read as sentence punctuation or part of the text. Together with the four time serializations, two casing differences, two grouped numbers and three valid alternate reads, that gives 26 cases to recheck for evaluator sensitivity. The team edit stopped after turn one. These observations do not establish a revised success rate.','',
  '## How to reproduce','',
  'The [dataset](generated/workflows.json) contains the user turns and action IDs. The [runner](../benchmarks/core.ts) alternates strategy order on isolated SQLite databases. Baseline discovers schemas through MCP. Optimized preloads candidate schemas. '+original.filter(blocked).length+' quota-blocked attempts in the [initial run](../artifacts/benchmark-reports/original-quota-run.json) were replaced after reset. All other original observations, including the timeout, were retained. The comparison spans two quota windows, and the default model version and cache conditions could vary.','',
  'Regenerate this audit offline with `bun run report:audit`. The [Antigravity pilot](agy-benchmark-results.md) covers five different paired trials. Compare providers only after matched runs.','');
await writeFile(new URL('../docs/benchmark-audit.md',import.meta.url),lines.join('\n'));
