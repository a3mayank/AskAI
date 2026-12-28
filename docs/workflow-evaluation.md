# Workflow evaluation

Run `bun run check:workflows` from the project root. Each case uses a new SQLite database, applies migrations, seeds synthetic data, executes reference actions and reads back the result. The check fails for duplicate IDs, repeated prompts, a missing module or a failed assertion. [The scenario index](../artifacts/evaluation-results/workflows.json) lists prompts, action IDs and expected answer patterns. Placeholders such as {calendarId} are filled from each trial's database.

| Cases | What they exercise |
| --- | --- |
| 10 original cases | Lookup, misspellings, implicit intent, linked writes, follow-up, ambiguity, approval, unsupported requests, denied permissions and amending a linked task |
| 49 setup or change requests | One write per module from M02 through M50, including unsent drafts, weekly hours, enrollment and payment requests |
| 32 lookups | Read synthetic records using their issued identifiers, return a stored fact and preserve state |
| 9 two-turn edits | Retrieve a record, use the reference in a follow-up, change the requested field and preserve unrelated fields |

The [original cases](../evaluations/scenarios/workflows.ts) specify per-case database assertions. [Catalog cases](../evaluations/scenarios/catalog-workflows.ts) include fixture dependencies, expected inputs, final answer patterns and verification reads. Time-sensitive booking dates resolve to a future Monday in UTC. Setup and reference reads use a separate registry from the observed agent. Approval during synthetic fixture creation applies only to that private database.

The [reference runner](../evaluations/check-workflows.ts) executes the expected steps directly. It also tests the grader with missing calls, incorrect inputs, extra writes and reversed multi-step calls. The approval case expects a pending decision. Unsupported and ambiguous requests check for protected state. Offline replay supplies no generated answers, tool discovery scores, model timings or costs.

## Live comparison

The default provider is Antigravity. Run `bun run benchmark:core --pilot` for five paired workflows. The trace goes to `artifacts/benchmark-reports/agy-core-five.json`. The full Antigravity suite writes `agy-core-suite.json`. For historical Codex comparisons, set `AGENT_PROVIDER=codex` explicitly. The following original trace names refer to Codex.

- `bun run benchmark:core --case=revise-teams` runs one paired conversation. The first turn requests the team name and the second changes it.
- `bun run benchmark:core` retains the original 10-case pilot.
- `bun run benchmark:core --all` runs all 100 cases once per strategy. Each repetition uses the local signed-in CLI and consumes account usage. Set model, reasoning level and pricing before the run as described in [the submission guide](submission.md).
- `bun run report:core` renders the saved results. The full comparison writes `artifacts/benchmark-reports/core-suite.json`. Keep the trace with the report and check the observation count before drawing conclusions. The runner checkpoints after each trial.

The live runner scores selection, arguments, answer, resulting state and unexpected writes. A successful reference run demonstrates that the expected actions and assertions work. Agent success requires the model to choose and execute them from the prompts.
