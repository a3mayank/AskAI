# Ask AI

Ask AI is a local CRM prototype. You describe a task in chat, Antigravity CLI (agy) chooses business actions through MCP, and Fastify executes them against a synthetic SQLite database. The Contacts page lets you inspect the records and audit history produced by those actions.

## Submission materials

- [100-workflow Antigravity (`agy`) paired benchmark](docs/agy-benchmark-results.md) (`96/100` baseline, `97/100` optimized, **−33.45%** median completion)
- [100-workflow Codex paired benchmark & failure audit](docs/benchmark-audit.md) (`84/100` both, −29.77% median completion)
- [100 workflow cases and automated grading](docs/workflow-evaluation.md)
- [Submission guide and video script](docs/submission.md)
- [Action catalog with input and output schemas](docs/generated/catalog.json)
- [Workflow prompts and expected actions](docs/generated/workflows.json) and [executable state assertions](evaluations/scenarios/workflows.ts)
- [Discovery probes](docs/generated/discovery.json)
- [Demo video](artifacts/AskAI-replay.mp4)

## Architecture and agent design

```mermaid
flowchart LR
    Browser["Vue 3 chat UI"] -->|"HTTP + SSE"| API["Fastify backend"]
    API -->|"AgentProvider.execute"| Agent["Agent wrapper (agy default / codex)"]
    Agent -.->|"Optional candidate schema prefetch"| API
    Agent -->|"stdio MCP"| MCP["Ask AI MCP server"]
    MCP -->|"HTTP catalog & execute"| API
    API -->|"Zod-validated handlers"| Registry["ActionRegistry (50 modules, 500 actions)"]
    Registry --> Prisma["Prisma + SQLite"]
```

- **Frontend (`frontend/`):** Vue 3 + Vite chat interface with SSE progress streaming, saved conversation history, in-chat approval cards for sensitive writes, browser dictation/read-aloud, and views to inspect CRM records directly.
- **Backend (`backend/`):** Fastify API owning the [ActionRegistry](backend/src/registry/index.ts), Zod input/output validation, confirmation gating (`ActionConfirmation`), conversation persistence, local delivery/automation workers, and SQLite state via Prisma.
- **Agent (`agent/`):** Provider abstraction ([provider.factory.ts](agent/src/providers/provider.factory.ts)) defaulting to Antigravity CLI (`agy`) with optional Codex (`AGENT_PROVIDER=codex`). Translates CLI JSONL streams into normalized chat/tool/usage events.
- **MCP (`mcp/`):** Thin stdio bridge exposing `list_modules`, `search_actions`, `describe_action`, and `execute_action` to the agent CLI by forwarding to Fastify.

## Module catalog, schemas, and registration

The registry contains **50 business modules × 10 actions = 500 executable actions** with machine-readable Zod input/output schemas exported to [catalog.json](docs/generated/catalog.json). Every action has a stable catalog ID (e.g. `M01.A04`), key (`contacts.update`), description, risk level (`read` or write/confirmation-gated), input/output schemas, and a stateful handler.

To register a new module without rewriting the core agent:
1. Add any required Prisma models and migration under `backend/src/database/`.
2. Define 10 actions with `defineAction` (typed Zod schemas, risk category, stateful handler) following [tasks.ts](backend/src/modules/crm/tasks.ts).
3. Register the module in [backend/src/registry/index.ts](backend/src/registry/index.ts).
4. Add handler tests, workflow assertions, and regenerate [catalog.json](docs/generated/catalog.json) with `bun run export:catalog`.

Once registered, the action is automatically searchable and executable through MCP and chat.

## Tool selection, context management, and execution

- **Tool selection (`optimized` vs. `baseline`):** In `baseline` mode, the model discovers actions through MCP (`list_modules` → `search_actions` → `describe_action`). In `optimized` mode (default), the agent wrapper prefetches likely candidate action schemas via `POST /actions/candidates` (up to 10 shortlisted candidates) while keeping full MCP discovery available as a fallback when an action is missing.
- **Context management:** Each turn runs an ephemeral CLI session seeded with the system prompt, saved conversation history, and candidate schemas. Messages, tool arguments, tool results, and approvals are persisted in SQLite (`Conversation`, `ChatMessage`, `ChatExecution`, `ChatExecutionEvent`, `ActionConfirmation`).
- **Execution & safety:** Fastify validates every action input and output with Zod, executes mutations in Prisma transactions paired with audit/activity rows, and pauses destructive or outbound actions (archive, merge, send, launch, publish) for explicit in-chat approval bound to the previewed payload.

## What is real versus mocked

| Real (end-to-end) | Mocked / simulated locally |
| --- | --- |
| Live LLM reasoning via signed-in `agy` (default) or `codex` CLI | External CRM integrations (no live HighLevel account required) |
| Node.js/Fastify API, Zod validation, MCP stdio protocol | SMS & Email delivery (local simulator + background worker; no carrier/SMTP) |
| Persistent SQLite database via Prisma (records, history, approvals, audit logs) | Payments, quotes, refunds, publishing, webhooks, and open/click tracking |
| Vue 3 chat UI, SSE streaming, browser speech recognition/synthesis | Synthetic fixtures generated by `bun run db:seed` |

## Latency, cost, and quality trade-offs

Both providers were benchmarked on the same **100-workflow paired suite** (200 isolated SQLite trials per provider, alternating `baseline` / `optimized` order, no automatic retries). Declared targets: `direct p95 ≤ 15 s`, `complex p95 ≤ 60 s`, `100%` strict success, `0` unintended writes, `≥ 30%` median completion reduction.

| Provider & strategy | Strict pass | Selection | Flagged writes | First useful p50 / p95 | Direct p50 / p95 | Complex p50 / p95 | Completion median | Tool calls | Input tokens (cached) | Output tokens |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `agy` baseline | 96 / 100 | 100 / 100 | 0 | 14.28 s / 21.25 s | 18.83 s / 31.08 s | 38.05 s / 53.55 s | 20.44 s | 660 | 8.39M (5.66M) | 122.0K |
| `agy` optimized | **97 / 100** | **100 / 100** | **0** | **8.71 s / 12.67 s** | **12.63 s / 21.01 s** | **27.27 s / 46.89 s** | **13.60 s (−33.45%)** | **220 (−66.7%)** | **4.54M (2.41M)** | **85.3K (−30.1%)** |
| `codex` baseline | 84 / 100 | 96 / 100 | 0 | 15.87 s / 20.16 s | 19.74 s / 28.41 s | 41.66 s / 69.95 s | 20.04 s | 476 | 5.86M (5.44M) | 25.4K |
| `codex` optimized | 84 / 100 | 100 / 100 | 0 | 9.84 s / 15.15 s | 13.78 s / 20.30 s | 27.52 s / 39.76 s | 14.07 s (−29.77%) | 184 (−61.3%) | 4.02M (3.60M) | 16.2K (−36.2%) |

- **Trade-off summary:** Preloading candidate schemas eliminates discovery round-trips (cutting tool calls by 61–67% and input tokens by 31–46%) without losing action-selection accuracy (`100/100` on both providers). `agy` met the `≥ 30%` median reduction (**−33.45%**), `complex p95 ≤ 60 s`, and `0` unintended writes; `direct p95 ≤ 15 s` remained missed (21.01 s `agy`, 20.30 s `codex`) largely due to per-turn CLI subprocess/model overhead.
- **Cost accounting:** Neither CLI exposes exact subscription spend, internal model call counts, hidden retries, or cache-write tokens. For Codex, [benchmark-audit.md](docs/benchmark-audit.md) reports API-equivalent estimates using OpenAI `gpt-6-luna` Standard-tier rates (`$0.10` uncached input / `$0.01` cached / `$0.50` output per 1M tokens, checked `2026-12-28`): `$0.1090` baseline (`$0.00130`/pass) vs. `$0.0866` optimized (`$0.00103`/pass). Both reports also include illustrative pilot sensitivity weights (`$1 / $0.10 / $4`).
- **Failure review:** On `agy`, all 7/200 strict failures were rubric strictness mismatches (trailing period, UTC `.000Z` suffix, lowercase industry string, and an honest refusal missing the answer regex)—zero execution errors, timeouts, or unintended writes. On `codex`, 31 of 32 failures were similar formatting/alternate-read strictness issues plus 1 CLI timeout.

## Known limitations & scaling beyond 500 actions

- **Limitations:** Single-workspace local prototype with no app-level authentication or multi-tenant isolation; per-turn CLI startup limits direct-request tail latency (`direct p95 > 15 s`); CLI runtimes do not expose internal model-call counts, hidden retries, or exact invoice charges; `check:actions` invokes handlers directly in tests while separate approval tests cover confirmation cards; browser mic capture/playback depend on browser support.
- **Scaling beyond 500 actions:** Precompute a versioned hybrid search index (lexical + embedding) over action metadata, retrieve a bounded shortlist (top-`k` schemas) with wider MCP discovery fallback on misses, keep Zod validation and confirmation enforcement strictly on the server, run evaluations in isolated databases with bounded concurrency, and track retrieval recall/misses and added round trips against independent paraphrases as the catalog grows.

## Reading guide

Start with [Core requirements, demo and acceptance checks](docs/core-readiness.md).

1. Read [Architecture and repository map](docs/architecture.md) to see what each workspace owns and how to read the code.
2. Follow [The full chat lifecycle](docs/chat-lifecycle.md) to trace a request from the Send button to SQLite and back. It includes a contact update, a follow-up, an event sequence, and the failure paths.
3. Use the setup below to reproduce the flow locally.

## Run locally

### Choose the agent runtime

Ask AI uses Antigravity CLI (`agy`) by default for chat, the live evaluations and both benchmark runners. Run `agy login` once and check `agy usage`. Use `AGY_BIN` for a custom executable. If your root `.env` already specifies `AGENT_PROVIDER=codex`, change it to `AGENT_PROVIDER=agy` and restart the API. The sidebar identifies the connected provider. An unavailable or signed-out CLI returns an error without switching providers. Select `AGENT_PROVIDER=codex` explicitly to return to Codex.

Each Antigravity turn runs a headless sandboxed session in a temporary directory. The per-turn MCP configuration points to Ask AI’s local backend. Approvals stay in the chat interface. Antigravity reports usage through its own account. Ask AI leaves its USD estimate empty because the configured Codex prices do not apply.

`bun run benchmark:core --pilot` runs lookup, indirect task creation, follow-up, approval and unsupported requests with both strategies on synthetic records. A full paired evaluation uses `bun run benchmark:core --all`. Antigravity files start with `agy-` in `artifacts/benchmark-reports/`. These live commands consume the selected provider’s usage.

Prerequisites are Node.js 24 or newer, Bun, and Antigravity CLI 1.6.4 or newer signed in to your account. Bun installs packages and launches the workspace scripts. The API, agent wrapper, and MCP server run on Node.js.

```bash
node --version
bun --version
agy --version
agy usage
bun install
cp -n .env.example .env
bun run db:generate
bun run db:deploy
bun run db:seed
```

If the CLI reports that you are signed out, run `agy login`. Set `AGY_BIN` to the executable path if the backend cannot find it. The repository uses the root `.env` for local configuration.

Run these commands in separate terminals from the project root.

```bash
bun run dev:backend
```

```bash
bun run dev:frontend
```

Open [Ask AI](http://127.0.0.1:5173/). The default backend runs on port 3000. The backend’s selected CLI subprocess launches MCP for each turn, so normal chat uses the two commands above.

Try **Find Sarah Morgan and tell me her email address.** Then ask **What is her phone number?** in the same conversation. Open **Contacts** in the sidebar to inspect the underlying record and any recorded changes. The [worked example](docs/chat-lifecycle.md#worked-example-update-a-contact) walks through a write.

## Local configuration

| Variable | Default or example | Purpose |
|---|---|---|
| `BACKEND_HOST` and `BACKEND_PORT` | `127.0.0.1` and `3000` | Fastify bind address |
| `BACKEND_URL` | `http://127.0.0.1:3000` | Backend address used by Vite, agent prefetch, and MCP. Update the URL if you change the port. |
| `DATABASE_URL` | `file:src/database/ask-ai.db` | SQLite file. Relative paths resolve from `backend/`. |
| `AGENT_PROVIDER` | `agy` | Antigravity by default. Select `codex` explicitly for Codex usage. |
| `AGY_BIN` | `agy` | Antigravity executable on PATH or absolute path |
| `AGY_MODEL` | CLI default | Optional model ID from `agy models` |
| `AGY_STRATEGY` | `optimized` | Candidate catalog or `baseline` discovery |
| `CODEX_BIN` | `codex` | Codex executable on PATH or an explicit executable path |
| `CODEX_STRATEGY` | `optimized` | Preload action schemas, or select `baseline` to use model-driven discovery |
| `CODEX_MODEL` | `gpt-6-luna` in optimized mode | Override with a model available to your CLI account. Baseline uses the CLI model default when the variable is unset. |
| `CODEX_REASONING_EFFORT` | `low` in optimized mode | Optional Codex reasoning override |

The seed command inserts missing fixtures by ID and preserves edits to existing fixtures. For a fresh manual demo, point `DATABASE_URL` at a new SQLite file and run `bun run db:deploy` and `bun run db:seed` against it. The evaluation scripts create and clean up their own isolated databases.

## Checks and evaluation

| Command | What it exercises |
|---|---|
| `bun run typecheck` | TypeScript across all workspaces |
| `bun run eval:notes-tags` | Two live agent turns linking a note and a tag to a synthetic contact |
| `bun run eval:automations` | Live campaign and workflow drafting in an isolated database with no approval |
| `bun run eval:email-templates` | Live template creation, draft personalization and snapshot verification after an edit |
| `bun run eval:inbox` | Simulated incoming text, read state, private comment and unsent reply in one conversation |
| `bun run eval:lists-fields` | Live custom value change followed by a fresh smart list count |
| `bun run eval:companies` | Live agent workflow across Companies and Contacts in an isolated database |
| `bun run test:backend` | Chat streaming and storage, action validation, and Contacts persistence |
| `bun run test:agent` | Antigravity and Codex invocation, event parsing, and schema prefetch using a CLI fixture |
| `bun run test:mcp` | MCP tool registration and backend response forwarding |
| `bun run build:frontend` | Vue typechecks and production build |
| `bun run eval:contacts` | Five live agent scenarios with database assertions |
| `bun run benchmark:contacts-latency` | Live baseline and optimized comparisons on contact lookup and update |
| `CODEX_MODEL=gpt-6-luna bun run benchmark:contacts-latency -- --optimized-only` | Live optimized runs with the specified model |

The live evaluation and benchmark use the signed-in agent CLI and consume account usage. They start their own backend with synthetic fixtures. See the [100-workflow Antigravity results](docs/agy-benchmark-results.md) (`96/100` baseline, `97/100` optimized, −33.45% median completion) and [100-workflow Codex comparison](docs/benchmark-audit.md) (`84/100` both, −29.77% median completion) for full paired measurements. Older pilot traces (`contacts-e2e-optimized.json`, `contacts-latency-fast.json`) remain under `artifacts/`.

## Current scope

The assignment in [assignment PDF](HighLevel%20Hiring%20Assignment%20Ask%20AI%20Framework.pdf) calls for 50 modules and 500 actions. The current implementation registers **500 actions across fifty modules (Contacts, Companies, Leads, Opportunities, Pipelines, Tasks, Notes, Tags, Smart Lists, Custom Fields, Conversations, SMS, Email, Message Templates, Campaigns, Workflows, Event Triggers, Forms, Surveys, Calendars, Appointments, Availability, Booking Pages, Events, Products, Prices, Quotes, Invoices, Payments, Subscriptions, Coupons, Orders, Refunds, Tax Rules, Websites, Funnels, Landing Pages, Blogs, Media Assets, Courses, Lessons, Enrollments, Communities, Memberships, Reviews, Business Listings, Support Tickets, Users, Teams and Reports)**. See the [commerce and publishing walkthrough](docs/orders-content.md). See the [Courses through Reports walkthrough](docs/workspace.md). Chat history, execution traces, the Contacts page, dictation, and read-aloud are implemented. Contact archive and merge require an [in-chat review](docs/chat-lifecycle.md#reviewing-an-archive-or-merge). The [Companies walkthrough](docs/companies.md) covers cross-module chat and verification. On the 100-workflow paired suite, `agy` passed **96/100** (baseline) and **97/100** (optimized); Codex passed **84/100** on both strategies. Read the [Antigravity report](docs/agy-benchmark-results.md) and [Codex failure analysis](docs/benchmark-audit.md).

### M03 Leads

Try “Find Sarah Morgan and create a lead linked to her contact from the Facebook campaign.” Then ask “Record a budget of 5000 and score that lead 85.” Open **Leads** and expand the name to verify the answers. Ask “Convert that lead into an opportunity” and review the confirmation card.

Leads support creation, lookup, search, edits, owner assignment, source tracking, qualification answers, scoring (0–100), disqualification with a reason and conversion. Both closing actions require confirmation. Conversion creates one opportunity with the current owner in the same transaction. The Leads page shows its name and ID. Full opportunity management belongs to M04.

### M04–M06 sales workflow

1. Ask “Create a pipeline named Direct Sales with Discovery and Proposal stages. Create an opportunity named Orion Renewal worth 1250 in its Proposal stage.”
2. In the same conversation ask “Create one high priority task titled Call buyer linked to that opportunity.”
3. Check **Pipelines** for stage order, probability and deal counts. Open **Opportunities** to inspect the value and stage. Expand **Call buyer** under **Tasks** to compare its opportunity ID with the expanded deal.

A lead conversion and a standalone deal both appear in Opportunities. Closed deals must be reopened before editing. Pipelines with open deals cannot be archived. Only empty stages can be removed. Chat asks for approval before marking deals won or lost, archiving pipelines, removing stages or cancelling tasks.

Run `bun run eval:sales` to repeat the two-turn agent CLI check with temporary SQLite data. It consumes CLI usage and saves its trace under `artifacts/evaluation-results/sales-e2e.json`. The [workflow test](backend/tests/sales.test.ts) exercises all 30 actions without a model call.

### M07 Notes and M08 Tags

Try these messages in one conversation using a contact from your Contacts page.

1. “Add a note saying ‘Buyer prefers morning calls’ to Sarah Morgan and create and apply the VIP tag to that contact.”
2. “Pin that note and change that tag color to #4361ee.”
3. “Update the note to say ‘Call after 10 AM’ and show me the revision history.”

Open **Notes**, select **Pinned only**, then expand the history to compare versions. Open **Tags**, search for VIP and expand it to check the linked contact. Mutations are requested through chat. Use a unique tag name or ask to reuse an existing tag.

The [Notes actions](backend/src/modules/crm/notes.ts) save a version for the initial text and every text change. Pinning and changing links preserve the version. Detaching a note keeps its content. Deletion requires confirmation and removes its revisions and links.

The [Tags actions](backend/src/modules/crm/tags.ts) use case-insensitive names. Applying the same tag twice creates a single assignment. Merging tags keeps the target color and combines assignments. Merging tags and deleting unused tags require approval. A tag in use must be detached from all records before deletion.

[Record links](backend/src/modules/crm/record-links.ts) use a singular record type and an ID. Supported types are contact, company, lead, opportunity, pipeline, stage and task. Contact and company merges move links to the retained record. A stage with notes or tags must be unlinked before removal.

Run `bun run test:backend` for isolated action and confirmation tests. Run `bun run eval:notes-tags` for the signed-in agent CLI check with temporary synthetic records. It consumes CLI usage and saves the trace under `artifacts/evaluation-results/notes-tags-e2e.json`.

### M09 Smart Lists and M10 Custom Fields

Pick a contact in the local Contacts page. Replace Morgan Lane in these prompts with that name and keep the same chat open.

1. “Create a numeric contact custom field called Renewal Amount and set it to 850 for Morgan Lane.”
2. “Create a contact smart list named Renewals where that field is at least 500. Preview it and name the matching people.”
3. “Change that contact’s Renewal Amount to 100. How many contacts match that list now?”

Open **Custom Fields** to check the type, constraints and saved values. Open **Smart Lists** and expand Renewals to inspect the live results. Use **Download CSV** for matching record IDs, names and the values used in filtering. Refresh after changing a value in another tab. The live evaluation uses temporary records and consumes the selected CLI’s usage.

The [field actions](backend/src/modules/crm/custom-fields.ts) handle text, numbers, booleans, dates and dropdowns. Send null to clear a value. Retiring a choice preserves existing selections. An archived definition retains its values and is visible under **Include archived**. Renaming a label preserves rules because they reference the field ID.

The [smart list actions](backend/src/modules/crm/smart-lists.ts) save up to 25 rules and evaluate them against the current database when previewed, counted or exported. Select all to require every condition or any to accept one. Use a singular record type, a built-in key, tag name via the tag key, or custom:<fieldId>. For example, use the following rule after replacing FIELD_ID with the ID returned by custom_fields.list.

```json
{"field":"custom:FIELD_ID","operator":"gte","value":500}
```

Smart list deletion and field archival require review. Remove references from saved rules before archiving a field. Deleting a list preserves its matching records. Contact and company merges fill missing custom values on the retained record, which keeps its own value when both records have one.

### M11 Conversations and M12 SMS

**SMS is simulated locally.** No carrier, API key or mobile device is involved. Status “delivered” means the local simulator added a reply to the CRM timeline. The [CRM inbox](backend/src/modules/crm/conversations.ts) uses CrmThread and CrmEntry. AskAI chat messages and approvals are stored separately. Each contact has at most one thread per channel. SMS is the first supported channel.

Try this in one chat with a synthetic contact that has a phone number.

1. “Simulate an incoming SMS from Morgan Lane asking ‘Is the demo still available?’ Show me unanswered conversations.”
2. “Mark that conversation read, add an internal comment saying ‘Check calendar’, and draft a reply saying ‘Yes, what time works?’”
3. Open **Conversations** and select **unanswered**. Expand the thread to see the incoming message and private comment. Open **SMS** and filter by **draft** to check the reply.
4. “Send that draft in the local simulation.” Check the contact, phone and message on the approval card. After approval, the delivered reply clears the unanswered flag. Reading the thread and posting a team comment have independent effects.
5. “Simulate an incoming SMS saying STOP from the same contact.” Check the opt-out in Conversations and the contact’s SMS preference.

The [SMS actions](backend/src/modules/crm/sms.ts) estimate segments using GSM-7 and UCS-2. A send or schedule requires a draft and a chat approval. Scheduling uses a future ISO timestamp with a timezone. The backend processes due messages at startup and every five seconds while running, up to 100 per cycle. Restarting resumes pending work. Opting out, changing the phone or archiving the contact cancels pending scheduled messages. The worker rechecks the phone and permission before simulated delivery.

Run `bun run eval:inbox` with a signed-in agent CLI to reproduce steps 1 and 2 using a temporary database. The [inbox tests](backend/tests/inbox.test.ts) cover segmentation, routing, schedules and opt-outs. The [approval tests](backend/tests/confirmations.test.ts) cover phone changes and repeated approvals.

### M13 Email and M14 Message Templates

**Email runs in a local simulation.** No mailbox, SMTP connection or external provider is used. A delivered status means the local worker recorded a reply in the email conversation. Each contact has separate SMS and email threads.

Use a synthetic contact with an email address. Try these messages in one chat.

1. “Create an email template called Demo invite with subject Welcome {{firstName}} and body Hello {{firstName}}, are you free on {{day}}?”
2. “Use Demo invite to draft an email for Morgan Lane with firstName Morgan and day Monday. Keep it as a draft.”
3. “Update that template’s body to Hello {{firstName}}, see you on {{day}}. Preview the original draft.”

Open **Message Templates** to compare versions and try sample values. Previewing creates no draft. In **Email**, filter by draft to verify that the original message still asks about availability. Changes to a template apply to future drafts. **Conversations** shows incoming messages and approved simulated replies alongside internal comments.

The [template actions](backend/src/modules/crm/templates.ts) accept plain text and up to 50 distinct variable names. A variable starts with a letter and may contain letters, digits and underscores. The subject and body share the same values. Supply a values object such as `{"firstName":"Morgan","day":"Monday"}`. Email requires a single-line subject. SMS templates omit the subject. A channel mismatch or missing value prevents draft creation. Preview with expectedVersion to detect stale edits. Restoring an old version creates a new revision. Restore and archive require confirmation.

The [email actions](backend/src/modules/crm/email.ts) create drafts for active contacts with a valid email address and permission. Sending or scheduling requires a separate chat approval showing the recipient, subject, message and timing. Use a future ISO timestamp with a timezone for scheduling. The [shared delivery worker](backend/src/modules/crm/delivery.ts) checks the current destination and permission again before recording simulated delivery. Unsubscribing cancels scheduled email while preserving SMS preferences. Inbound messages are simulated and never restore consent.

Run `bun run eval:email-templates` with a signed-in agent CLI to repeat the workflow in a temporary database. The trace is written to `artifacts/evaluation-results/email-templates-e2e.json`. Run `bun run test:backend` for the [module tests](backend/tests/email-templates.test.ts) and [chat approval checks](backend/tests/confirmations.test.ts).

### M15 Campaigns and M16 Workflows

A **campaign** schedules a series of reusable SMS or email messages. A **workflow** can also create contact tasks, apply tags and remove tags. Both run once for a reviewed audience. Messages use the local simulator. Tasks and tag assignments are persisted in the CRM.

#### Try a campaign

1. Choose a synthetic contact with email permission. Replace Morgan Lane in these prompts with that name.
2. “Create an email template named Demo reminder, subject Demo tomorrow, body Hi {{firstName}}, see you tomorrow.”
3. “Create a draft campaign called Demo Week for Morgan Lane. Add an email step using Demo reminder. Schedule the start for tomorrow at 10 AM Asia/Kolkata.”
4. Expand **Demo Week** in **Campaigns** to inspect the timing and steps. Setting a start time alone leaves the draft inactive.
5. “Launch Demo Week.” Review the actual recipients, destinations, start time and rendered text before confirming. Ask to pause it to hold outstanding steps. Resuming requires approval.
6. After execution, expand the same row to see local delivery counts and skipped reasons. Look up the resulting messages under **Email** or **SMS**.

#### Try a workflow

1. “Create a workflow named Demo Follow-up for Morgan Lane. First create a task called Call buyer. Then apply the existing VIP tag 30 minutes later. Validate and leave unpublished.” Create the tag first if needed.
2. Open **Workflows**. Review the validation result. In chat, replace step 1 with a different task title or remove step 2. Step numbers begin at 1.
3. “Publish Demo Follow-up.” Approval creates a queue. Check **Tasks** for the first result, then open the workflow for per-contact history. Pause holds outstanding work. Publishing a paused workflow resumes its existing queue.

#### From chat to an execution receipt

- The [action definitions](backend/src/modules/crm/automations.ts) accept contact IDs or a contact Smart List. Drafts are editable. Launch, resume and publish go through [chat confirmation](backend/src/services/conversations/confirmations.ts). No contact enters the queue before approval.
- Review resolves the current audience and [template content](backend/src/modules/crm/templates.ts). The firstName and lastName placeholders default to each contact. Pass other placeholders in values. The approval binds the reviewed destinations and rendered content. A changed audience or rendered message expires the preview. Later changes to list membership and template content leave approved work intact.
- The [worker](backend/src/modules/crm/automation-worker.ts) stores each effect and its receipt together. It checks contact activity, address and channel permission again before delivery. It skips unavailable destinations and records why. An invalid queued operation fails that contact’s remaining sequence without rolling back earlier committed effects.
- Start times use ISO timestamps with a timezone. The planned time of each step is the start plus accumulated delays in minutes. A contact’s steps execute in order. Overdue steps can run after restart or resume. The backend checks on startup and every five seconds while running, with up to 100 due steps per pass. A zero-delay successor becomes eligible on the next pass.
- Each local run supports up to 100 contacts, 20 steps and 500 contact-step combinations. Completion means processing ended. Check failed and skipped counts before interpreting results. A delivered message is a simulated delivery, with no open/click tracking.

Run `bun run eval:automations` to create and verify both drafts with the signed-in agent CLI against temporary synthetic data. Run `bun run test:backend` for the [execution tests](backend/tests/automations.test.ts) and [review lifecycle tests](backend/tests/confirmations.test.ts).

### M17 Event Triggers and M18 Forms

Run `bun run db:deploy` on an older workspace before restarting the backend. [Walk through an intake workflow](docs/intake.md) and inspect its results in Forms, Event Triggers and Tasks. Run `bun run check:release` to exercise the registered handlers and regenerate the action catalog.

### M19 Surveys and M20 Calendars

Run `bun run db:generate` and `bun run db:deploy` on an existing installation. Restart the app. [Try the seeded survey and calendar walkthrough](docs/surveys-calendars.md) with `bun run demo:core --scheduling`.

### M21 Appointments and M22 Availability

Run `bun run db:generate` and `bun run db:deploy` on an existing workspace, then restart the app. [Try the local scheduling workflow](docs/scheduling.md) with `bun run demo:core --scheduling`.

### M23 Booking Pages and M24 Events

Run `bun run db:generate` and `bun run db:deploy` when upgrading. Restart the workspace. Run `bun run demo:core --events` to [try the booking page and event demo](docs/booking-events.md).

### M25–M29 Products, Prices, Quotes, Invoices and Payments

After updating run `bun run db:generate` and `bun run db:deploy`. Restart the app. Run `bun run demo:core --commerce` for an isolated [quote-to-payment walkthrough](docs/commerce.md). All delivery, acceptance and payment activity is simulated locally.
