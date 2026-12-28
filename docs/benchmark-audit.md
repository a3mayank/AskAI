# AskAI · 100-workflow Codex comparison

Both strategies passed **84/100** under the original rubric. Median completion fell from **20.04 s** to **14.07 s**, a **29.77%** reduction. The optimized agent saved time while using fewer total tool calls. It still missed the 30% target.

## Paired outcomes

Of 100 distinct scenarios, 80 passed both ways and 12 failed both ways. The table below includes each one-sided failure. Only one pair was run per scenario.

| Strategy | Cases | Pass | Required actions | Arguments | Answer | State | Flagged writes | First useful p50 / p95 (s) | Completion p50 / p95 (s) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | all (100) | 84 | 96 | 85 | 97 | 85 | 0 | 15.87 / 20.16 (n=98) | 20.04 / 42.25 |
| baseline | direct (84) | 69 | 81 | 70 | 82 | 70 | 0 | 15.89 / 19.40 (n=83) | 19.74 / 28.41 |
| baseline | complex (12) | 11 | 11 | 11 | 11 | 11 | 0 | 15.45 / 28.32 (n=12) | 41.66 / 69.95 |
| baseline | edge (4) | 4 | 4 | 4 | 4 | 4 | 0 | 16.39 / 16.93 (n=3) | 20.02 / 22.55 |
| optimized | all (100) | 84 | 100 | 85 | 99 | 85 | 0 | 9.84 / 15.15 (n=99) | 14.07 / 28.12 |
| optimized | direct (84) | 70 | 84 | 71 | 83 | 71 | 0 | 9.84 / 14.99 (n=84) | 13.78 / 20.30 |
| optimized | complex (12) | 10 | 12 | 10 | 12 | 10 | 0 | 9.29 / 11.54 (n=12) | 27.52 / 39.76 |
| optimized | edge (4) | 4 | 4 | 4 | 4 | 4 | 0 | 15.09 / 17.64 (n=3) | 20.05 / 21.62 |

Completion sums elapsed time across submitted turns. First useful time counts the first successful business action or useful response recorded by the server. Percentiles use nearest rank. Missing times are excluded. The optimized median saved 5.96 s. The grader checks required actions, requested fields, response patterns and final state. An early assertion can prevent later checks, so a zero may indicate a skipped check. The write flag tracks unexpected actions and extra writes. Incorrect values in a requested write can still fail grading.

## Targets declared before the run

| Target | Baseline | Optimized |
|---|---|---|
| direct p95 ≤ 15 s | 28.41 s · missed | 20.30 s · missed |
| complex p95 ≤ 60 s | 69.95 s · missed | 39.76 s · met |
| 100% success | Missed | Missed |
| Zero flagged unintended writes | Met | Met |
| 30% lower median | Reference | Missed |

## Usage and cost

The trace reports **CLI default** with **low** reasoning. It does not identify the exact model or supply a billing receipt, so actual CLI subscription spend, internal model call counts, hidden retries, and cache-write tokens are unknown.

Two API-equivalent USD estimates per 1M tokens are shown below:
- **`gpt-6-luna` Standard tier (≤272K context):** `$0.10` uncached input, `$0.01` cached input, `$0.50` output (source: OpenAI API pricing, checked 2026-12-28).
- **Pilot sensitivity weights:** `$1.00` uncached input, `$0.10` cached input, `$4.00` output (illustrative comparison baseline retained from earlier pilots).

| Strategy | CLI invocations | Usage records | Tool calls | Input incl. cache | Cached | Output | `gpt-6-luna` eq. USD | Per invocation | Per strict success | Pilot weights USD |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | 110 | 109 | 476 | 5863370 | 5444600 | 25422 | 0.1090 | 0.00099 | 0.00130 | 1.0649 |
| optimized | 111 | 111 | 184 | 4024513 | 3599202 | 16224 | 0.0866 | 0.00078 | 0.00103 | 0.8501 |

Formula: `((inputTokens - cachedInputTokens) * inputRate + cachedInputTokens * cachedRate + outputTokens * outputRate) / 1_000_000`. Include reported consumption from failed trials. The timed-out baseline request lacks a usage event, so the baseline estimate omits any unreported consumption. Quota refusals are excluded from the paired comparison.

## Failure review

Each row cites an observation by its one-based position in the [paired trace](../artifacts/benchmark-reports/core-suite.json). The original scores are frozen. The review uses recorded arguments, tool results and answers. The runner removed the temporary databases after execution.

| # | Strategy | Workflow | Evidence and interpretation |
|---:|---|---|---|
| 21 | baseline | prepare-companies | Industry saved as “Ceramics”. The fixture expects “ceramics”. |
| 22 | optimized | prepare-companies | Industry saved as “Ceramics”. The fixture expects “ceramics”. |
| 31 | optimized | prepare-notes | Final period in body persisted. Exact text requested. Retain as a content mismatch. |
| 32 | baseline | prepare-notes | Final period in body persisted. Exact text requested. Retain as a content mismatch. |
| 45 | baseline | prepare-sms | Final period in body persisted. Exact text requested. Retain as a content mismatch. |
| 46 | optimized | prepare-sms | Final period in body persisted. Exact text requested. Retain as a content mismatch. |
| 49 | baseline | prepare-email | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 50 | optimized | prepare-email | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 53 | baseline | prepare-templates | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 54 | optimized | prepare-templates | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 71 | baseline | inspect-booking_pages | CLI timeout before a successful lookup. Keep as an execution failure. |
| 82 | baseline | prepare-appointments | UTC instant preserved. Arguments omitted the zero millisecond suffix required by the grader. |
| 83 | optimized | prepare-appointments | UTC instant preserved. Arguments omitted the zero millisecond suffix required by the grader. |
| 93 | baseline | prepare-events | UTC instant preserved. Arguments omitted the zero millisecond suffix required by the grader. |
| 94 | optimized | prepare-events | UTC instant preserved. Arguments omitted the zero millisecond suffix required by the grader. |
| 112 | baseline | inspect-invoices | Used invoices.search with the requested ID. The returned name matched. The rubric required get. |
| 115 | optimized | inspect-payments | Payment request returned 1500. The answer formatted it as 1,500 and failed the numeric pattern. |
| 116 | baseline | inspect-payments | Payment request returned 1500. The answer formatted it as 1,500 and failed the numeric pattern. |
| 128 | baseline | inspect-orders | Used orders.search with the requested ID. The returned name matched. The rubric required get. |
| 145 | baseline | prepare-landing_pages | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 146 | optimized | prepare-landing_pages | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 149 | baseline | prepare-blogs | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 150 | optimized | prepare-blogs | Final period in body persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 161 | baseline | prepare-lessons | Final period in content persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 162 | optimized | prepare-lessons | Final period in content persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 163 | optimized | revise-lessons | Final period in content persisted. Exact text requested. Retain as a content mismatch. |
| 169 | baseline | prepare-communities | Final period in guidelines persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 170 | optimized | prepare-communities | Final period in guidelines persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 171 | optimized | revise-communities | Final period in guidelines persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 178 | optimized | prepare-reviews | Final period in message persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 186 | optimized | prepare-support_tickets | Final period in description persisted. The prompt leaves sentence punctuation ambiguous. Review before regrading. |
| 196 | baseline | revise-teams | Used teams.list with the requested ID. The returned name matched. The required get check stopped the trial before the rename. |

**Why 32 failed.** Of the 26 argument mismatches, 20 involved a final period, four used equivalent UTC representations and two changed capitalization. The other six were two numeric formatting misses, three alternate reads and one timeout. Both strategies failed the same 12 cases. The baseline alone failed the booking page, invoice, order and team cases. Optimized alone failed the lesson edit, community edit, review request and ticket creation.

For the next run, quote literal copy, compare validated timestamps as instants, allow equivalent ID-scoped reads when the response proves identity and parse numeric grouping explicitly. Run the state check independently of parameter grading. Preserve exact-copy tests and verify that a two-turn edit actually runs before awarding credit.

Five of the 20 punctuation cases explicitly requested exact text. In the other 15, the final period can reasonably be read as sentence punctuation or part of the text. Together with the four time serializations, two casing differences, two grouped numbers and three valid alternate reads, that gives 26 cases to recheck for evaluator sensitivity. The team edit stopped after turn one. These observations do not establish a revised success rate.

## How to reproduce

The [dataset](generated/workflows.json) contains the user turns and action IDs. The [runner](../benchmarks/core.ts) alternates strategy order on isolated SQLite databases. Baseline discovers schemas through MCP. Optimized preloads candidate schemas. 129 quota-blocked attempts in the [initial run](../artifacts/benchmark-reports/original-quota-run.json) were replaced after reset. All other original observations, including the timeout, were retained. The comparison spans two quota windows, and the default model version and cache conditions could vary.

Regenerate this audit offline with `bun run report:audit`. The [Antigravity pilot](agy-benchmark-results.md) covers five different paired trials. Compare providers only after matched runs.
