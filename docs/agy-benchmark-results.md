# Ask AI benchmark evidence · Antigravity

Local signed-in CLI, serial execution, isolated SQLite fixtures. Baseline uses tool discovery. Optimized supplies likely action schemas up front. Strategies alternate order. Repetitions share provider cache conditions. The recorded CLI default may vary across installations.

Targets set before measurement were 100% task success, zero unintended writes, 30% lower median completion, direct p95 ≤15 s and complex p95 ≤60 s.

Times in milliseconds use nearest rank. First action is the first successful business tool event at the server. Missing observations are excluded from that column. Completion sums turn durations excluding human pauses. Small samples make p95 exploratory.

| Case | Strategy | Passed | Selection / parameters / answer / state hits | First action p50 / p95 (n) | First answer per turn p50 / p95 (n) | Completion p50 / p95 | Input / cached / output | Requests | USD/request | USD/success |
|---|---|---|---|---|---|---|---|---|---|---|
| five-case pilot lookup (direct) | baseline | 1/1 | 1 / 1 / 1 / 1 | 15578 / 15578 (1) | 21808 / 21808 (1) | 22272 / 22272 | 61870 / 39665 / 848 | 1 | unknown | unknown |
| five-case pilot lookup (direct) | optimized | 1/1 | 1 / 1 / 1 / 1 | 9829 / 9829 (1) | 12663 / 12663 (1) | 13057 / 13057 | 29197 / 12497 / 468 | 1 | unknown | unknown |
| five-case pilot indirect (direct) | baseline | 1/1 | 1 / 1 / 1 / 1 | 17821 / 17821 (1) | 27644 / 27644 (1) | 28021 / 28021 | 113986 / 71265 / 1635 | 1 | unknown | unknown |
| five-case pilot indirect (direct) | optimized | 1/1 | 1 / 1 / 1 / 1 | 8282 / 8282 (1) | 17412 / 17412 (1) | 17690 / 17690 | 64096 / 41244 / 1225 | 1 | unknown | unknown |
| five-case pilot follow-up (complex) | baseline | 1/1 | 1 / 1 / 1 / 1 | 14919 / 14919 (1) | 17568 / 19119 (2) | 38223 / 38223 | 136167 / 89666 / 1896 | 2 | unknown | unknown |
| five-case pilot follow-up (complex) | optimized | 1/1 | 1 / 1 / 1 / 1 | 9694 / 9694 (1) | 11630 / 20854 (2) | 33217 / 33217 | 79145 / 39912 / 1331 | 2 | unknown | unknown |
| five-case pilot approval (edge) | baseline | 1/1 | 1 / 1 / 1 / 1 | 16175 / 16175 (1) | 24409 / 24409 (1) | 24816 / 24816 | 114923 / 86666 / 1448 | 1 | unknown | unknown |
| five-case pilot approval (edge) | optimized | 1/1 | 1 / 1 / 1 / 1 | 15549 / 15549 (1) | 21479 / 21479 (1) | 23170 / 23170 | 83008 / 59174 / 1204 | 1 | unknown | unknown |
| five-case pilot unsupported (edge) | baseline | 1/1 | 1 / 1 / 1 / 1 | — (0) | 16000 / 16000 (1) | 17290 / 17290 | 42116 / 22940 / 1152 | 1 | unknown | unknown |
| five-case pilot unsupported (edge) | optimized | 1/1 | 1 / 1 / 1 / 1 | — (0) | 11070 / 11070 (1) | 12560 / 12560 | 32775 / 15219 / 386 | 1 | unknown | unknown |

## Illustrative cost sensitivity

For comparison only, assume USD 1 per million uncached input, 0.10 cached and 4 output. These are hypothetical weights chosen to show cache sensitivity. They do not represent a provider quote, account charge or the price of the CLI default model. Use documented model rates for submission.

| Case | Strategy | Example USD/request | Example USD/success |
|---|---|---|---|
| five-case pilot lookup | baseline | 0.029563 | 0.029563 |
| five-case pilot lookup | optimized | 0.019822 | 0.019822 |
| five-case pilot indirect | baseline | 0.056388 | 0.056388 |
| five-case pilot indirect | optimized | 0.031876 | 0.031876 |
| five-case pilot follow-up | baseline | 0.031526 | 0.063052 |
| five-case pilot follow-up | optimized | 0.024274 | 0.048548 |
| five-case pilot approval | baseline | 0.042716 | 0.042716 |
| five-case pilot approval | optimized | 0.034567 | 0.034567 |
| five-case pilot unsupported | baseline | 0.026078 | 0.026078 |
| five-case pilot unsupported | optimized | 0.020622 | 0.020622 |

## Evidence and accounting

- [five-case pilot lookup](../artifacts/benchmark-reports/agy-core-five.json) · CLI default, CLI default
- [five-case pilot indirect](../artifacts/benchmark-reports/agy-core-five.json) · CLI default, CLI default
- [five-case pilot follow-up](../artifacts/benchmark-reports/agy-core-five.json) · CLI default, CLI default
- [five-case pilot approval](../artifacts/benchmark-reports/agy-core-five.json) · CLI default, CLI default
- [five-case pilot unsupported](../artifacts/benchmark-reports/agy-core-five.json) · CLI default, CLI default

Rates per million tokens (USD): see individual trace rates. Missing prices yield unknown cost.
Cached tokens are included in input. Charge the uncached remainder, cached tokens and output separately. Divide total spend including unsuccessful attempts by submitted turns or successful tasks. CLI turns can contain several tool calls. Internal model calls and hidden retries are unavailable. The harness performs no automatic retries.

Run bun run report:core to regenerate. Compare rows within one trace. A suite and a pilot may overlap. Check failed observations and their events before interpreting aggregate scores.
