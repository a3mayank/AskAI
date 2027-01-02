# Ask AI — Project Folder, Module & File Guide

A complete map of every folder, all 50 business modules (500 actions), and the key source files across the repository. Designed for onboarding and quick navigation during architecture walkthroughs or interviews.

---

## 1. Top-Level Directory Map

| Path | Role |
| --- | --- |
| [`frontend/`](../frontend/) | Vue 3 + Vite web app: chat UI, SSE progress streaming, approval cards, voice controls, and CRM inspection views. |
| [`backend/`](../backend/) | Node.js + Fastify API, Zod-validated `ActionRegistry` (50 modules, 500 actions), Prisma + SQLite persistence, confirmation gating, and local background workers. |
| [`agent/`](../agent/) | Provider abstraction (`agy` default, optional `codex`), system prompt builder, candidate schema prefetch, and CLI JSONL event translation. |
| [`mcp/`](../mcp/) | Thin stdio MCP server exposing 4 tools (`list_modules`, `search_actions`, `describe_action`, `execute_action`) that forward to Fastify over HTTP. |
| [`evaluations/`](../evaluations/) | Offline catalog checks, 500-action handler smoke tests, 100-workflow reference suite, catalog exporter, and disposable demo launcher. |
| [`benchmarks/`](../benchmarks/) | Live paired `baseline` vs. `optimized` benchmark runner, streaming SSE client, and report/audit generators. |
| [`scripts/`](../scripts/) | Targeted end-to-end live CLI validation scripts for individual feature slices (contacts, companies, sales, inbox, etc.). |
| [`docs/`](../docs/) | Architecture notes, chat lifecycle, module walkthroughs, benchmark reports, and generated JSON catalogs. |
| [`artifacts/`](../artifacts/) | Saved evaluation results, paired benchmark traces (`agy-core-suite.json`, `core-suite.json`), and demo video. |
| [`package.json`](../package.json) | Root Bun workspace scripts (`dev:*`, `db:*`, `check:*`, `eval:*`, `benchmark:*`, `report:*`, `test:*`). |
| [`.env.example`](../.env.example) | Local runtime, provider (`AGENT_PROVIDER`, `AGY_*`, `CODEX_*`), and API-equivalent pricing configuration. |

---

## 2. End-to-End Request Flow

1. **Browser → Fastify:** Vue (`useChat.ts` → `api.ts`) sends `POST /api/chat` (proxied by Vite to Fastify `POST /chat`) and opens an SSE stream.
2. **Fastify → Agent:** `conversation.service.ts` persists the user turn, loads history, and calls `AgentProvider.execute()` (`agent/src/providers/provider.factory.ts`).
3. **Optional Prefetch (`optimized` mode):** `agent/src/discovery/candidates.ts` calls `POST /actions/candidates` to shortlist up to 10 likely action schemas into the prompt; `baseline` skips this.
4. **Agent CLI ↔ MCP ↔ Fastify:** The signed-in CLI (`agy` or `codex`) spawns `mcp/src/index.ts` over stdio. MCP forwards tool calls via `mcp/src/clients/backend.client.ts` to Fastify (`GET /modules`, `GET /actions`, `GET /actions/:id`, `POST /actions/:id/execute`).
5. **Validation, Persistence & Streaming:** Fastify validates inputs/outputs with Zod (`backend/src/registry/action.ts`), runs mutations in Prisma transactions against SQLite (or creates an `ActionConfirmation` card for sensitive writes), streams progress/messages/usage events back to the browser, and stores the full execution trace.

---

## 3. Workspace File Breakdown

### `frontend/` — Vue 3 Chat & Module UI

| File | Responsibility |
| --- | --- |
| [`src/App.vue`](../frontend/src/App.vue) | App shell: left conversation history sidebar, header status pill (`Antigravity connected`), center chat/view area, right 50-module catalog panel, hash-based routing (`#chat`, `#contacts`, `#companies`, `#tasks`, etc.). |
| [`src/composables/useChat.ts`](../frontend/src/composables/useChat.ts) | Reactive chat state: active conversation, message list, SSE streaming handler, stop/abort controller, and confirmation decisions. |
| [`src/composables/useVoice.ts`](../frontend/src/composables/useVoice.ts) | Browser SpeechRecognition dictation into the draft box and SpeechSynthesis read-aloud playback. |
| [`src/components/chat/ChatMessage.vue`](../frontend/src/components/chat/ChatMessage.vue) | Renders user/assistant messages, live execution status line, tool traces, read-aloud button, and embedded confirmation cards. |
| [`src/components/chat/ConfirmationCard.vue`](../frontend/src/components/chat/ConfirmationCard.vue) | In-chat approve/cancel card displaying the exact previewed payload for sensitive/outbound actions. |
| [`src/services/api.ts`](../frontend/src/services/api.ts) | HTTP & SSE client for `/api/agent/status`, `/api/modules`, `/api/conversations`, `/api/chat`, and confirmation decisions. |
| [`src/services/actions.ts`](../frontend/src/services/actions.ts) | Helper to invoke backend action endpoints from module views. |
| [`src/services/contacts.ts`](../frontend/src/services/contacts.ts), [`companies.ts`](../frontend/src/services/companies.ts) | Typed API clients for Contacts and Companies inspection profiles. |
| [`src/views/*.vue`](../frontend/src/views/) | 15 inspection views covering all 50 modules (listed in Section 4 below). |
| [`vite.config.ts`](../frontend/vite.config.ts) | Dev server (`127.0.0.1:5173`) and `/api` → `BACKEND_URL` proxy. |

---

### `backend/` — Fastify API, Registry, Workers & SQLite

#### Entry & Config
| File | Responsibility |
| --- | --- |
| [`src/server.ts`](../backend/src/server.ts) | Starts the Fastify listener and background workers. |
| [`src/app.ts`](../backend/src/app.ts) | App factory: wires Prisma client, `ActionRegistry`, `AgentProvider`, and registers all route plugins. |
| [`src/config/env.ts`](../backend/src/config/env.ts) | Environment variable parsing and defaults. |

#### Registry
| File | Responsibility |
| --- | --- |
| [`src/registry/action.ts`](../backend/src/registry/action.ts) | `defineAction()` helper, `ActionError`, Zod input/output schema validation, and risk gating (`read` / `write` / confirmation-required). |
| [`src/registry/action-registry.ts`](../backend/src/registry/action-registry.ts) | In-memory catalog indexing modules/actions by ID (`M01.A04`) and key (`contacts.update`), keyword search, and candidate ranking. |
| [`src/registry/index.ts`](../backend/src/registry/index.ts) | Central `createActionRegistry()` factory registering all **50 modules**. |

#### API Routes (`src/api/`)
| File | Endpoints & Purpose |
| --- | --- |
| [`src/api/health/routes.ts`](../backend/src/api/health/routes.ts) | `GET /health` health check. |
| [`src/api/chat/routes.ts`](../backend/src/api/chat/routes.ts) | `GET /agent/status` and `POST /chat` (SSE streaming turn execution). |
| [`src/api/conversations/routes.ts`](../backend/src/api/conversations/routes.ts) | List/fetch saved conversations, events, and `POST /conversations/:id/confirmations/:confirmationId`. |
| [`src/api/actions/routes.ts`](../backend/src/api/actions/routes.ts) | `GET /modules`, `GET /actions`, `POST /actions/candidates`, `GET /actions/:identifier`, `POST /actions/:identifier/execute`. |
| [`src/api/contacts/routes.ts`](../backend/src/api/contacts/routes.ts) | `GET /contacts/:id` full profile (owner, relationships, activity timeline). |
| [`src/api/booking-preview.ts`](../backend/src/api/booking-preview.ts) | Preview helpers for booking pages/events. |
| [`src/api/content-preview.ts`](../backend/src/api/content-preview.ts) | Preview helpers for web content/publishing. |

#### Services (`src/services/`)
| File | Responsibility |
| --- | --- |
| [`src/services/conversations/conversation.service.ts`](../backend/src/services/conversations/conversation.service.ts) | Turn orchestration: claims execution lock, persists messages/events, streams agent events, updates title. |
| [`src/services/conversations/confirmations.ts`](../backend/src/services/conversations/confirmations.ts) | Pending approval lifecycle: create proposal, verify payload freshness, execute on confirm, cancel cleanly. |
| [`src/services/conversations/conversation.error.ts`](../backend/src/services/conversations/conversation.error.ts) | Structured conversation error types. |
| [`src/services/usage.ts`](../backend/src/services/usage.ts) | `readRates()` and `estimateCost()` for token/USD accounting (deducts cached input before applying uncached rate). |

#### Database (`src/database/`)
| Path | Responsibility |
| --- | --- |
| [`schema/schema.prisma`](../backend/src/database/schema/schema.prisma) | Full SQLite schema (CRM entities, chat persistence, confirmations, unified tables `WebContent` / `WorkspaceRecord`). |
| [`migrations/`](../backend/src/database/migrations/) | Incremental Prisma SQL migrations. |
| [`seeds/seed.ts`](../backend/src/database/seeds/seed.ts) | Idempotent seed script populating realistic synthetic data across **all 50 modules** via `ActionRegistry`. |
| [`client.ts`](../backend/src/database/client.ts), [`url.ts`](../backend/src/database/url.ts) | LibSQL/Prisma client factory and `DATABASE_URL` resolver. |

#### Shared CRM Helpers & Workers (`src/modules/crm/`)
| File | Responsibility |
| --- | --- |
| [`operations.ts`](../backend/src/modules/crm/operations.ts) | Shared transaction helper, validation checks (`check`), and common CRUD utilities for modules M17–M50. |
| [`record-links.ts`](../backend/src/modules/crm/record-links.ts) | Polymorphic record linking helper used by Notes and Tags (`contact`, `company`, `lead`, `opportunity`, `pipeline`, `stage`, `task`). |
| [`delivery.ts`](../backend/src/modules/crm/delivery.ts) | Shared local SMS/Email delivery simulator & scheduler (runs on startup and every 5s). |
| [`automation-worker.ts`](../backend/src/modules/crm/automation-worker.ts) | Local Campaign & Workflow step execution worker with receipt tracking and permission re-checks. |
| [`checkout.ts`](../backend/src/modules/crm/checkout.ts) | Shared pricing/order/tax calculation helper. |
| [`web-content.ts`](../backend/src/modules/crm/web-content.ts) | Shared persistence logic for `websites`, `funnels`, `landing_pages`, and `blogs` (`WebContent` table). |
| [`workspace.ts`](../backend/src/modules/crm/workspace.ts) | Shared persistence logic for `courses` through `reports` (`WorkspaceRecord` table). |

---

### `agent/` — Provider Abstraction, Prompting & Discovery

| File | Responsibility |
| --- | --- |
| [`src/index.ts`](../agent/src/index.ts) | Package entry point / CLI chat helper. |
| [`src/providers/provider.interface.ts`](../agent/src/providers/provider.interface.ts) | `AgentProvider`, `AgentEvent`, `AgentRequest`, and `ProviderStatus` contracts. |
| [`src/providers/provider.factory.ts`](../agent/src/providers/provider.factory.ts) | Selects `AgyProvider` (default) or `CodexProvider` from `AGENT_PROVIDER`. |
| [`src/providers/agy/index.ts`](../agent/src/providers/agy/index.ts) | Runs headless sandboxed `agy` CLI sessions with per-turn MCP config and translates output events. |
| [`src/providers/codex/index.ts`](../agent/src/providers/codex/index.ts) | Runs headless `codex` CLI sessions with optional model/reasoning overrides and schema prefetch. |
| [`src/providers/codex/events.ts`](../agent/src/providers/codex/events.ts) | Parses Codex JSONL stdout into normalized `AgentEvent` objects. |
| [`src/discovery/candidates.ts`](../agent/src/discovery/candidates.ts) | Calls `POST /actions/candidates` to prefetch up to 10 relevant action schemas in `optimized` mode. |
| [`src/prompts/system.ts`](../agent/src/prompts/system.ts) | System prompt defining agent behavior, confirmation rules, honesty about capabilities, and output formatting. |

---

### `mcp/` — Stdio MCP Bridge

| File | Responsibility |
| --- | --- |
| [`src/index.ts`](../mcp/src/index.ts) | Process entry point connecting `McpServer` over stdio transport. |
| [`src/server.ts`](../mcp/src/server.ts) | Creates the MCP server and registers the 4 discovery/execution tools. |
| [`src/clients/backend.client.ts`](../mcp/src/clients/backend.client.ts) | Thin HTTP client forwarding MCP tool calls to Fastify (`BACKEND_URL`). |
| [`src/tools/list-modules.ts`](../mcp/src/tools/list-modules.ts) | `list_modules` — lists all 50 modules and action counts. |
| [`src/tools/search-actions.ts`](../mcp/src/tools/search-actions.ts) | `search_actions` — keyword search across all 500 actions. |
| [`src/tools/describe-action.ts`](../mcp/src/tools/describe-action.ts) | `describe_action` — returns full input/output schemas and risk level for one action. |
| [`src/tools/execute-action.ts`](../mcp/src/tools/execute-action.ts) | `execute_action` — executes an action by ID or key against Fastify. |
| [`src/tools/result.ts`](../mcp/src/tools/result.ts) | Formats backend responses and errors into MCP tool results. |

---

## 4. All 50 Business Modules (`M01`–`M50`, 10 Actions Each = 500 Total)

All modules live under [`backend/src/modules/crm/`](../backend/src/modules/crm/) and are registered in [`backend/src/registry/index.ts`](../backend/src/registry/index.ts).

| IDs | Domain | Modules & Keys | Backend Source File(s) | Frontend View |
| --- | --- | --- | --- | --- |
| `M01` | Core CRM | Contacts (`contacts.*`) | `contacts/` (`index.ts`, `contact.schema.ts`, `contact.service.ts`, `preview.ts`, `actions/*.ts`) | `ContactsView.vue` |
| `M02` | Core CRM | Companies (`companies.*`) | `companies/` (`index.ts`, `company.schema.ts`, `company.service.ts`, `preview.ts`, `actions/*.ts`) | `CompaniesView.vue` |
| `M03` | Core CRM | Leads (`leads.*`) | `leads/index.ts` | `LeadsView.vue` |
| `M04`–`M06` | Sales & Tasks | Opportunities, Pipelines, Tasks | `opportunities.ts`, `pipelines.ts`, `tasks.ts` | `OperationsView.vue` |
| `M07`–`M08` | Annotations | Notes, Tags | `notes.ts`, `tags.ts` *(+ `record-links.ts`)* | `AnnotationsView.vue` |
| `M09`–`M10` | Audiences | Smart Lists, Custom Fields | `smart-lists.ts`, `custom-fields.ts` | `AudiencesView.vue` |
| `M11`–`M13` | Inbox | Conversations, SMS, Email | `conversations.ts`, `sms.ts`, `email.ts` *(+ `delivery.ts`)* | `InboxView.vue` |
| `M14` | Messaging | Message Templates (`templates.*`) | `templates.ts` | `TemplatesView.vue` |
| `M15`–`M16` | Automation | Campaigns, Workflows | `automations.ts` *(+ `automation-worker.ts`)* | `AutomationsView.vue` |
| `M17`–`M18` | Intake | Event Triggers, Forms | `triggers.ts`, `forms.ts` | `IntakeView.vue` |
| `M19`–`M20` | Feedback & Cal | Surveys, Calendars | `surveys.ts`, `calendars.ts` | `SurveyCalendarView.vue` |
| `M21`–`M22` | Scheduling | Appointments, Availability | `appointments.ts`, `availability.ts` | `SchedulingView.vue` |
| `M23`–`M24` | Booking | Booking Pages, Events | `booking-pages.ts`, `events.ts` | `BookingEventsView.vue` |
| `M25`–`M29` | Commerce | Products, Prices, Quotes, Invoices, Payments | `products.ts`, `prices.ts`, `billing.ts`, `payments.ts` | `CommerceView.vue` |
| `M30`–`M34` | Orders & Tax | Subscriptions, Coupons, Orders, Refunds, Tax Rules | `subscriptions.ts`, `coupons.ts`, `orders.ts`, `refunds.ts`, `tax-rules.ts` *(+ `checkout.ts`)* | `ExtensionView.vue` |
| `M35`–`M39` | Web & Media | Websites, Funnels, Landing Pages, Blogs, Media Assets | `websites.ts`, `funnels.ts`, `landing-pages.ts`, `blogs.ts`, `media-assets.ts` *(+ `web-content.ts`)* | `ExtensionView.vue` |
| `M40`–`M42` | Learning | Courses, Lessons, Enrollments | `learning.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |
| `M43`–`M44` | Community | Communities, Memberships | `communities.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |
| `M45`–`M46` | Reputation | Reviews, Business Listings | `reputation.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |
| `M47` | Support | Support Tickets (`support_tickets.*`) | `support-tickets.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |
| `M48`–`M49` | Org | Users, Teams | `people.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |
| `M50` | Analytics | Reports (`reports.*`) | `reports.ts` *(+ `workspace.ts`)* | `ExtensionView.vue` |

---

## 5. Evaluation, Benchmarks, Scripts & Artifacts

### `evaluations/`
| File | Purpose |
| --- | --- |
| [`export.ts`](../evaluations/export.ts) | Generates [`docs/generated/catalog.json`](generated/catalog.json) with all 50 modules and 500 Zod-derived JSON schemas. |
| [`check-core.ts`](../evaluations/check-core.ts) | Offline HTTP/catalog validation, one read per module, and initial candidate retrieval recall checks (`artifacts/evaluation-results/core.json`). |
| [`check-actions.ts`](../evaluations/check-actions.ts) | Runs backend tests and verifies **500/500** handlers succeed (`artifacts/evaluation-results/actions.json`). |
| [`check-workflows.ts`](../evaluations/check-workflows.ts) | Replays all 100 reference workflows against isolated SQLite DBs without invoking an LLM. |
| [`scenarios/workflows.ts`](../evaluations/scenarios/workflows.ts) | 10 core scenarios (lookup, typo, indirect, 3-module, follow-up, ambiguity, approval, unsupported, permission, amend-task). |
| [`scenarios/catalog-workflows.ts`](../evaluations/scenarios/catalog-workflows.ts) | 90 catalog scenarios spanning M02–M50 (49 writes, 32 lookups, 9 two-turn edits) + grader helpers. |
| [`scenarios/core.ts`](../evaluations/scenarios/core.ts) | Discovery probe prompts for retrieval recall checks. |
| [`demo.ts`](../evaluations/demo.ts) | Launches a disposable SQLite workspace with `Casey Vale` + two `Jordan Kim` contacts (optional `--scheduling`, `--events`, `--commerce`, `--publishing` flags). |

### `benchmarks/`
| File | Purpose |
| --- | --- |
| [`core.ts`](../benchmarks/core.ts) | Live paired benchmark runner (`baseline` vs. `optimized`, alternating order, checkpointed per trial, resumable with `--all --resume`). Holds the pre-declared `goals`. |
| [`stream.ts`](../benchmarks/stream.ts) | Streaming SSE chat client used by the benchmark harness. |
| [`report.ts`](../benchmarks/report.ts) | Summarizes pilot traces into Markdown tables (`docs/agy-benchmark-results.md` / `docs/benchmark-results.md`). |
| [`paired-audit.ts`](../benchmarks/paired-audit.ts) | Rebuilds the 100-workflow Codex comparison, cost estimates, and failure audit (`docs/benchmark-audit.md`). |
| [`contacts-latency.ts`](../benchmarks/contacts-latency.ts) | Early targeted Contacts latency comparison script. |

### `scripts/`
Targeted live CLI E2E validators (`validate-contacts-e2e.ts`, `validate-companies-e2e.ts`, `validate-sales-e2e.ts`, `validate-notes-tags-e2e.ts`, `validate-lists-fields-e2e.ts`, `validate-inbox-e2e.ts`, `validate-email-templates-e2e.ts`, `validate-automations-e2e.ts`), each using an isolated temporary SQLite DB and saving JSON results under `artifacts/evaluation-results/`.

---

## 6. Quick Navigation Cheat Sheet (For Interviews)

| If asked to… | Open… |
| --- | --- |
| Add a 51st module or new action | [`backend/src/modules/crm/tasks.ts`](../backend/src/modules/crm/tasks.ts) → [`backend/src/registry/index.ts`](../backend/src/registry/index.ts) → `bun run export:catalog` |
| Explain tool discovery & candidate prefetch | [`agent/src/discovery/candidates.ts`](../agent/src/discovery/candidates.ts) + [`backend/src/registry/action-registry.ts`](../backend/src/registry/action-registry.ts) |
| Show how MCP calls reach the backend | [`mcp/src/server.ts`](../mcp/src/server.ts) + [`mcp/src/clients/backend.client.ts`](../mcp/src/clients/backend.client.ts) |
| Show approval/confirmation safety gating | [`backend/src/services/conversations/confirmations.ts`](../backend/src/services/conversations/confirmations.ts) + [`ConfirmationCard.vue`](../frontend/src/components/chat/ConfirmationCard.vue) |
| Show provider swapping (`agy` ↔ `codex`) | [`agent/src/providers/provider.factory.ts`](../agent/src/providers/provider.factory.ts) + [`provider.interface.ts`](../agent/src/providers/provider.interface.ts) |
| Show pre-declared benchmark targets & grader | [`benchmarks/core.ts`](../benchmarks/core.ts) + [`evaluations/scenarios/catalog-workflows.ts`](../evaluations/scenarios/catalog-workflows.ts) |
| Show cost formula & pricing assumptions | [`backend/src/services/usage.ts`](../backend/src/services/usage.ts) + [`benchmarks/paired-audit.ts`](../benchmarks/paired-audit.ts) |
| Inspect 50-module seeding | [`backend/src/database/seeds/seed.ts`](../backend/src/database/seeds/seed.ts) |
