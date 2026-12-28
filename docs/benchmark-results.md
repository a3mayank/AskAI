# Ask AI benchmark evidence

Local signed-in CLI, serial execution, isolated SQLite fixtures. Baseline uses tool discovery. Optimized supplies likely action schemas up front. Strategies alternate order. Repetitions share provider cache conditions. The recorded CLI default may vary across installations.

Targets set before measurement were 100% task success, zero unintended writes, 30% lower median completion, direct p95 ≤15 s and complex p95 ≤60 s.

Times in milliseconds use nearest rank. First action is the first successful business tool event at the server. Missing observations are excluded from that column. Completion sums turn durations excluding human pauses. Small samples make p95 exploratory.

| Case | Strategy | Passed | Selection / parameters / answer / state hits | First action p50 / p95 (n) | First answer per turn p50 / p95 (n) | Completion p50 / p95 | Input / cached / output | Requests | USD/request | USD/success |
|---|---|---|---|---|---|---|---|---|---|---|
| pilot amend-task (complex) | baseline | 1/1 | 1 / 1 / 1 / 1 | 19501 / 19501 (1) | — (0) | 54090 / 54090 | 133931 / 123540 / 727 | 2 | unknown | unknown |
| pilot amend-task (complex) | optimized | 1/1 | 1 / 1 / 1 / 1 | 11682 / 11682 (1) | — (0) | 44924 / 44924 | 122747 / 112578 / 580 | 2 | unknown | unknown |
| pilot lookup (direct) | baseline | 2/2 | 2 / 2 / 2 / 2 | 12928 / 13039 (2) | — (0) | 16045 / 16801 | 95062 / 87134 / 337 | 2 | unknown | unknown |
| pilot lookup (direct) | optimized | 2/2 | 2 / 2 / 2 / 2 | 8316 / 10043 (2) | — (0) | 11362 / 12914 | 59372 / 52505 / 201 | 2 | unknown | unknown |
| pilot three-modules (complex) | baseline | 1/1 | 1 / 1 / 1 / 1 | 19442 / 19442 (1) | — (0) | 31164 / 31164 | 85180 / 79881 / 479 | 1 | unknown | unknown |
| pilot three-modules (complex) | optimized | 1/1 | 1 / 1 / 1 / 1 | 12588 / 12588 (1) | — (0) | 28782 / 28782 | 76089 / 71213 / 361 | 1 | unknown | unknown |

## Illustrative cost sensitivity

For comparison only, assume USD 1 per million uncached input, 0.10 cached and 4 output. These are hypothetical weights chosen to show cache sensitivity. They do not represent a provider quote, account charge or the price of the CLI default model. Use documented model rates for submission.

| Case | Strategy | Example USD/request | Example USD/success |
|---|---|---|---|
| pilot amend-task | baseline | 0.012826 | 0.025653 |
| pilot amend-task | optimized | 0.011873 | 0.023747 |
| pilot lookup | baseline | 0.008995 | 0.008995 |
| pilot lookup | optimized | 0.006461 | 0.006461 |
| pilot three-modules | baseline | 0.015203 | 0.015203 |
| pilot three-modules | optimized | 0.013441 | 0.013441 |

## Evidence and accounting

- [pilot amend-task](../artifacts/benchmark-reports/core-pilot-amend-task.json) · CLI default, low
- [pilot lookup](../artifacts/benchmark-reports/core-pilot-lookup.json) · CLI default, low
- [pilot three-modules](../artifacts/benchmark-reports/core-pilot-three-modules.json) · CLI default, low

Rates per million tokens (USD): see individual trace rates. Missing prices yield unknown cost.
Cached tokens are included in input. Charge the uncached remainder, cached tokens and output separately. Divide total spend including unsuccessful attempts by submitted turns or successful tasks. CLI turns can contain several tool calls. Internal model calls and hidden retries are unavailable. The harness performs no automatic retries.

Run bun run report:core to regenerate. Compare rows within one trace. A suite and a pilot may overlap. Check failed observations and their events before interpreting aggregate scores.
