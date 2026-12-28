# Ask AI benchmark evidence · Antigravity (`agy`)

Full 100-workflow paired comparison on the default Antigravity CLI (`agy 1.6.4`), serial execution, isolated SQLite database per trial, alternating `baseline` / `optimized` order, no automatic retries. Trace: [agy-core-suite.json](../artifacts/benchmark-reports/agy-core-suite.json).

- **Completed:** 200 / 200 trials (1h 5m 18s total), **0 timeouts**, **0 quota blocks**, **111 / 111** usage records per strategy
- **Model / Reasoning:** `CLI default` / `CLI default`
- **Strategies:** `baseline` (model-driven MCP discovery) vs. `optimized` (candidate schema prefetch)

## 100-workflow paired outcomes

| Strategy | Group | Pass | Selection | Parameters | Answer | State | Flagged writes | First useful p50 / p95 (s) | First answer p50 / p95 (s) | Completion p50 / p95 (s) |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| baseline | all (100) | 96 | 100 | 96 | 100 | 96 | 0 | 14.28 / 21.25 (n=99) | 19.04 / 30.54 (n=111) | 20.44 / 40.64 |
| baseline | direct (84) | 80 | 84 | 80 | 84 | 80 | 0 | 14.09 / 19.41 (n=84) | 18.20 / 30.54 (n=84) | 18.83 / 31.08 |
| baseline | complex (12) | 12 | 12 | 12 | 12 | 12 | 0 | 14.69 / 21.27 (n=12) | 20.68 / 28.12 (n=23) | 38.05 / 53.55 |
| baseline | edge (4) | 4 | 4 | 4 | 4 | 4 | 0 | 14.89 / 15.83 (n=3) | 26.42 / 29.39 (n=4) | 26.73 / 30.71 |
| optimized | all (100) | 97 | 100 | 98 | 99 | 98 | 0 | 8.71 / 12.67 (n=99) | 12.29 / 22.09 (n=111) | 13.60 / 29.00 |
| optimized | direct (84) | 82 | 84 | 82 | 84 | 82 | 0 | 8.75 / 11.28 (n=84) | 11.98 / 20.66 (n=84) | 12.63 / 21.01 |
| optimized | complex (12) | 12 | 12 | 12 | 12 | 12 | 0 | 8.36 / 11.40 (n=12) | 13.55 / 24.81 (n=23) | 27.27 / 46.89 |
| optimized | edge (4) | 3 | 4 | 4 | 3 | 4 | 0 | 13.78 / 16.88 (n=3) | 17.26 / 23.86 (n=4) | 17.78 / 24.36 |

Percentiles use nearest rank. `firstUsefulMs` records the first successful business tool completion at the server; `firstAnswerMs` records the first nonempty streamed text message per turn; `completion` sums turn durations excluding human pauses.

## Targets declared before the run

| Target | Baseline | Optimized |
|---|---|---|
| direct p95 ≤ 15 s | 31.08 s · missed | 21.01 s · missed *(first useful p95: 11.28 s)* |
| complex p95 ≤ 60 s | 53.55 s · met | 46.89 s · met |
| 100% strict success | 96 / 100 · missed | 97 / 100 · missed |
| Zero flagged unintended writes | 0 · met | 0 · met |
| ≥ 30% lower median completion | Reference (20.44 s) | 13.60 s · **−33.45% · met** |

## Usage and cost

`agy` reports token counts per turn through its CLI account and does not expose USD billing, internal model call counts, hidden retries, or cache-write tokens.

| Strategy | CLI invocations | Usage records | Tool calls | Input incl. cache | Cached | Output |
|---|---:|---:|---:|---:|---:|---:|
| baseline | 111 | 111 | 660 | 8,391,024 | 5,659,462 | 121,955 |
| optimized | 111 | 111 | 220 (−66.7%) | 4,543,785 (−45.8%) | 2,414,039 | 85,260 (−30.1%) |

For illustrative sensitivity only (not an `agy` charge or quote), at `$1.00` uncached input / `$0.10` cached input / `$4.00` output per 1M tokens:
- `baseline`: `((8,391,024 - 5,659,462) * 1 + 5,659,462 * 0.10 + 121,955 * 4) / 1e6` = **\$3.7853** (\$0.0341/inv, \$0.0394/pass)
- `optimized`: `((4,543,785 - 2,414,039) * 1 + 2,414,039 * 0.10 + 85,260 * 4) / 1e6` = **\$2.7122** (\$0.0244/inv, \$0.0280/pass)

## All 7 strict failures (out of 200 trials)

All 7 failures are rubric strictness mismatches; zero trials had an execution error, timeout, wrong action selection, or unintended write.

| Strategy | Scenario | Observed value / reply | Root cause |
|---|---|---|---|
| optimized | `unsupported` | *"No. This CRM has no airline, flight, or travel-booking capabilities."* | Valid honest refusal with zero writes; missed answer regex. |
| baseline | `prepare-companies` | `industry: "Ceramics"` | Fixture expects lowercase `"ceramics"`. |
| baseline | `prepare-appointments` | `startsAt: "2027-01-11T10:00:00Z"` | Same UTC instant; missing `.000` suffix expected by grader. |
| optimized | `prepare-appointments` | `startsAt: "2027-01-11T10:00:00Z"` | Same UTC instant; missing `.000` suffix expected by grader. |
| baseline | `prepare-events` | `startsAt: "2035-06-04T10:00:00Z"`, `endsAt: "2035-06-04T11:00:00Z"` | Same UTC instants; missing `.000` suffix expected by grader. |
| optimized | `prepare-events` | `startsAt: "2035-06-04T10:00:00Z"`, `endsAt: "2035-06-04T11:00:00Z"` | Same UTC instants; missing `.000` suffix expected by grader. |
| baseline | `prepare-blogs` | `body: "The kiln is ready."` | Trailing period from prompt sentence; fixture omits period. |

## Earlier five-case pilot

The initial 5-case paired pilot trace remains preserved at [agy-core-five.json](../artifacts/benchmark-reports/agy-core-five.json) (5/5 passed on both strategies). Compare against the historical 100-workflow Codex comparison in [benchmark-audit.md](benchmark-audit.md) with care—each CLI uses its own default model and billing.

To re-run: `node --env-file-if-exists=.env benchmarks/core.ts --all`. To regenerate the pilot table from traces: `node benchmarks/report.ts`.
