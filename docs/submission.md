# Ask AI submission guide

## Live comparison

The [paired Antigravity report](agy-benchmark-results.md) covers 100 cases per strategy on the default `agy` runtime (96/100 baseline, 97/100 optimized; median completion dropped 20.44 s → 13.60 s, **−33.45%**, meeting the 30% target). The [paired Codex report](benchmark-audit.md) covers 100 cases per strategy (84/100 both; median completion 20.04 s → 14.07 s, −29.77%, missed the 30% target). Neither provider triggered the unintended-write flag. API-equivalent cost estimates use explicit documented rates (`gpt-6-luna` Standard tier and pilot sensitivity weights).

## Reproduce the evidence

Follow [local setup](../README.md) through database generation. Run the following from the project root.

| Command | What to inspect |
| --- | --- |
| `bun run check:release` | Catalog export, offline HTTP checks, candidate recall, type checks, action coverage, tests and Vue build |
| `bun run demo:core` | Local Vue and Fastify with a new migrated SQLite file and three fictional contacts. Stop with Ctrl+C and restart to reset. The normal workspace database is separate. |
| `bun run benchmark:core --case=amend-task` | Two strategies, two turns each. Inspect the task links and deadline assertions. Each run replaces its case report. |
| `bun run check:workflows` | Replay 100 reference cases across 50 modules without a model. See the [workflow dataset](../artifacts/evaluation-results/workflows.json) and [grading notes](workflow-evaluation.md). |
| `bun run benchmark:core --all` | Run the same 100 cases for two live strategies. One repetition starts 200 isolated trials. CLI usage applies. |
| `CORE_REPEATS=5 bun run benchmark:core` | Ten scenarios for both strategies, five repeats each. This produces 100 task attempts across ten distinct scenarios. CLI account usage applies. |
| `bun run report:audit` | Rebuild the [paired comparison and failure review](benchmark-audit.md) offline. |
| `bun run report:core` | Summarize Antigravity traces. Use `AGENT_PROVIDER=codex bun run report:core` to rebuild the historical Codex pilots. |

For a controlled comparison pin CODEX_MODEL and CODEX_REASONING_EFFORT in the local .env and record the CLI version. Fill in PRICE_INPUT_USD_PER_MILLION, PRICE_CACHED_INPUT_USD_PER_MILLION and PRICE_OUTPUT_USD_PER_MILLION for the same model. Cite the rate card and date alongside the report. Retain a copy of the original report before rerunning. The firstAnswerMs field on new turns records arrival of the first nonempty text message at the streaming HTTP client. Inspect the text to verify usefulness. Older traces carry server tool timing only.

The CLI makes real model requests. Prisma persists records and the agent calls business handlers through MCP. Data and delivery effects are local simulations. Review traces before sharing because prompts and tool results are stored verbatim.

## Recording script, approximately four minutes

Start a fresh demo. Keep Chat, Contacts, Tasks and the benchmark report available. Use one conversation throughout.

| Time | Say or type | Show |
| --- | --- | --- |
| 0:00–0:30 | Find Casey Vale and show the email address. | Chat progress, answer and casey@example.test in Contacts. |
| 0:30–1:00 | I keep forgetting to call Casey. Put “Call Casey” on my task list for that contact. | One open task attached to Casey. |
| 1:00–2:10 | Create a company named Comet Works. Link Casey Vale to it. Create one high-priority task called Demo call linked to both. | Show the company, the linked contact and the task priority. |
| 2:10–2:55 | Set only that task’s deadline to April 15, 2030 at noon UTC. | Check Demo call and verify Call Casey still has no deadline. |
| 2:55–3:30 | Change Jordan Kim’s phone to +12025550123. | Show the clarification and both unchanged contacts. |
| 3:30–4:00 | Open the results table. | Explain tool discovery, token totals, cost assumptions, actual successes, failures and sample limits. |

## How to extend the registry

Choose an unused module ID and ten stable action IDs. Follow [Tasks](../backend/src/modules/crm/tasks.ts) for typed validation, links, risk levels and stateful execution. Register the module in [the factory](../backend/src/registry/index.ts). Add migration and synthetic fixtures, preview and approval for sensitive writes, handler tests and workflow scenarios. Update the current catalog size assertion in [offline checks](../evaluations/check-core.ts). Regenerate the catalog with `bun run export:catalog`. The handler check verifies successful execution. The workflow evaluator separately inspects agent arguments, answers and persisted state.

Beyond 500 actions, precompute a versioned search index over the same metadata. Retrieve a small candidate set, fall back to wider discovery on misses and compare recall against independent paraphrases. Keep validation and confirmation on the server. Run fixtures in isolated databases, bound concurrency and retain a trace ID per attempt. Measure retrieval misses and added tool round trips as the catalog grows.

## Submission status

The current catalog covers 50 modules. The offline checks cover 100 distinct reference workflows and separately exercise all 500 handlers. The full paired Codex comparison is complete. The discovery probes and repeated measurements have separate purposes. The deployment target is local. Publishing the repository and recording the live video remain separate delivery steps.

## Pilot interpretation

All eight scored attempts in the three paired pilot files passed. The optimized lookup finished within 15 seconds twice. The three-module and amendment workflows each finished within 60 seconds once per strategy. The amendment saved 9.17 seconds over 54.09 seconds, about 17%. All three comparisons missed the 30% reduction target. The report uses nearest rank for percentiles. The earlier two-lookup midpoint calculation in the readiness notes uses the average of the middle two values.

The [original amendment trace](../artifacts/benchmark-reports/original-amend-task.json) records an evaluator failure. A verification read followed a successful update and the first grader required the update to be last. The corrected grader checks the last write, target ID, UTC instant and stored links. The paired rerun is reported separately. The original trace remains available for review.
