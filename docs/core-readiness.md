# Ask AI core requirements and acceptance

The active catalog has 50 modules and 500 actions. The assignment requires 50 modules and 500 actions. See [Courses through Reports](workspace.md) for the final eleven modules.

## What a user should experience

1. Open chat, start a conversation and type a request or use microphone input where supported. Show one changing execution line per response. Allow the user to stop a request, review the answer and use speech playback where supported.
2. Vue submits the message and conversation context to Fastify. The backend stores the turn, starts the configured agent and streams progress. The signed-in Codex CLI selects actions through MCP. The optimized path supplies likely schemas first and supports further discovery.
3. Fastify resolves action identifiers, validates input and applies business rules against SQLite through Prisma. Ask for clarification when multiple records match. For sensitive actions show the exact pending change and require explicit approval. Cancellation and stale approval must preserve the record.
4. Report completed steps and any failure accurately. Check the resulting records in Contacts or through a read action. Reopen the saved conversation and verify the history. A multi-action request can partially complete. Inspect existing records before retrying a failed step.

See [chat lifecycle](chat-lifecycle.md) for events and persistence and [architecture](architecture.md) for code ownership.

## Repeatable checks

Follow the [setup](../README.md) first. Run `bun run check:release` for offline checks, workspace type checking, backend, agent and MCP tests and the production UI build. Run `bun run check:core` for only the isolated catalog and retrieval checks. Inspect `artifacts/evaluation-results/core.json`.

- Require ten actions per active module, resolvable identifiers and schemas, rejection of invalid input and a successful read per module. Verify contact creation, lookup, update and protection against unapproved archive.
- Require at least 90% of the 104 prompts to include every expected action in the initial candidates. The tuning set improved from 31 to 36 hits. This measures availability to the agent. Positive execution of every action needs separate fixtures.
- Use `bun run benchmark:core --case=lookup` or `bun run benchmark:core --case=three-modules` for a live pilot. Each strategy gets a fresh synthetic database. These commands use the signed-in CLI and consume provider usage. Reports under `artifacts/benchmark-reports/` overwrite the corresponding pilot on rerun. Save a copy before comparing revisions.
- For the [100-case suite](workflow-evaluation.md) run `bun run benchmark:core --all`. Compare the same model, reasoning level and machine, record CLI version and cache conditions, and retain failures. The runner alternates strategy order. Check selection, parameters, answer, database state and unintended writes. Review ambiguous names, approval, missing permission, unsupported intent, typo, indirect requests and follow-ups individually.

## Pilot evidence

| Task | Baseline | Optimized | Outcome |
| --- | ---: | ---: | --- |
| Find Casey Vale’s email | 16.98 s | 12.55 s | Both passed |
| Create Comet Works, link Casey and add a high-priority Demo call task | 31.16 s | 28.78 s | Both passed |

Each cell represents one run. Targets for repeated runs are direct p95 at most 15 seconds, complex p95 at most 60 seconds, 30% lower median completion time, all tasks passing and zero unintended writes. These targets remain open. Report p50 and p95 separately by task class. First useful time measures the first successful business tool completion. Empty results can count and answers without a successful tool have no sample. Also measure visible answer latency during browser review.

Record input, cached input, output, CLI invocations, tool calls and retries. Internal model calls may be unavailable. Configure all three PRICE_*_USD_PER_MILLION values in [.env.example](../.env.example) via local .env for estimates. Charge cached input once at its own rate. Divide total estimated spend including failures by requests and separately by successful tasks. Missing rates mean unknown cost. Estimates are independent of subscription billing.

## Browser walkthrough and remaining acceptance

Use a disposable local database with synthetic data. Start the backend and frontend as described in the README. For a 2–5 minute walkthrough create a unique contact with a test email, find it by name, then say “Change only their phone number to 5550100.” Verify the record and audit history in Contacts. Substitute that name in the three-module prompt from [the benchmark](../benchmarks/core.ts). Verify the links and priority by reading the task. Request archive, cancel it and verify the contact remains active. Reload the conversation. Check microphone permission denial, speech playback, one-line progress, stop and recovery.

Finish the browser review and repeated comparison and investigate missed targets. See the [paired live results](benchmark-audit.md) for the release measurements and failure analysis. Keep the evaluation prompts independent of retrieval tuning.

## Verification on the current catalog

Run `bun run check:actions` to execute the backend tests with a per-worker record of successful action returns. The release check now requires every registered handler to complete at least once. All 500 passed input validation, handler execution and output validation. See `artifacts/evaluation-results/actions.json`. Some fixtures call the registry directly with confirmation granted. Separate approval tests cover the review flow.

Run `bun run demo:core` after setup for a temporary SQLite workspace containing Casey Vale. Open the printed local URL. Stop with Ctrl+C to remove the temporary database. Chat uses the configured CLI. In Chrome, asking for Casey Vale’s email returned casey@example.test in 12 seconds. “Change only their phone number to 5550100” took 16.5 seconds with one recovered action error. Contacts displayed both values. Both chat turns survived reload. Progress changed in place. Voice controls were present. Microphone capture, audible playback, stop and the full approval walkthrough remain open.

Two additional paired lookup trials passed in both orders. Baseline took 16.801 and 16.045 seconds. Optimized took 11.362 and 12.914 seconds. The midpoint median fell 26.1%, below the 30% target. The sample is too small for a reliable tail estimate. Price settings were absent so dollar cost remains unknown.

## Assignment review by page

The seven-page HighLevel Hiring Assignment Ask AI Framework PDF in the project root defines the submission.

| Pages | Requirement | Evidence and remaining gaps |
| --- | --- | --- |
| 1–3 | Node.js, Vue chat, LLM, synthetic state, extensible catalog and executable actions | The stack and registry are in place. 50 of 50 modules are active. Each module registers ten actions. Stateful mocks are acceptable. |
| 2–4 | Context, entity resolution, progress, clarification and grounded results | Lookup and follow-up edits worked in Chrome. Add assertions for retained filters, exclusions, dependent steps, partial failure and an amendment to a previous task set. Verify completed, pending and failed steps against actual execution. |
| 4–5 | Direct and complex p50 and p95 for first useful response and completion | The current first-useful timer records a successful tool event. Also timestamp a meaningful result visible to the user. Include clarification and unsupported responses. Preserve the backend timing as a diagnostic. |
| 5 | Cost per request and per successful task including retries | Record the actual model, cache behavior, rate source, date and test environment. Use estimated API-equivalent rates for CLI usage and label them. Include failures in total spend. Count requests separately from multi-turn tasks. Report unavailable internal model calls explicitly. |
| 5 | 100 reproducible scenarios and 500 handler smoke tests | [Offline workflows](workflow-evaluation.md) span all 50 modules. Both strategies passed [84 of 100](benchmark-audit.md) in the live Codex comparison. |
| 5 | Compare strategies fairly | Pin the same model and reasoning for both paths. Set targets first, save traces and document missed goals and quality regressions. Include costs and latency for retries. |
| 5–7 | Reproduction and submission | Verify reset from a clean checkout. Publish the catalog, schemas, registration guide, limitations, scaling beyond 500 actions, evaluation dataset, traces and benchmark report with the repository. Record a 2–5 minute video covering direct, indirect, three-module, follow-up, ambiguity or failure and benchmark results. |

The PDF allows provider choice. The default is Antigravity CLI. The full comparison used Codex. Voice and Contacts are useful project features. Prioritize the measured agent workflows, evaluation and submission deliverables for assignment acceptance.
