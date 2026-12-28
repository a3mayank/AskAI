# Architecture and repository map

[Project README](../README.md) · [Full chat lifecycle](chat-lifecycle.md)

## How the pieces fit

```mermaid
flowchart LR
    Browser["Vue browser app"] -->|"HTTP and SSE via Vite proxy"| API["Fastify backend"]
    API -->|"AgentProvider.execute"| Agent["Codex provider"]
    Agent -->|"Optional schema prefetch over HTTP"| API
    Agent -->|"Prompt on stdin"| Codex["Codex CLI process"]
    Codex -->|"MCP over stdio"| MCP["Ask AI MCP process"]
    MCP -->|"HTTP catalog and action requests"| API
    API -->|"Zod-validated handler"| Actions["Business action registry"]
    Actions --> Prisma["Prisma"]
    API -->|"Messages and execution events"| Prisma
    Prisma --> SQLite[("SQLite")]
    Codex -->|"JSONL on stdout"| Agent
```

The Browser-to-Fastify connection stays open for the duration of a chat turn. While that connection is open, MCP makes separate HTTP requests back to Fastify. The MCP server is a bridge to the action API. Business logic lives in the backend registry and handlers.

## Workspace ownership

| Location | Responsibility | Start reading |
|---|---|---|
| `frontend/` | Vue chat, saved conversation navigation, Contacts, microphone input, and read-aloud | [App.vue](../frontend/src/App.vue), [useChat.ts](../frontend/src/composables/useChat.ts), [api.ts](../frontend/src/services/api.ts) |
| `backend/` | Routes, conversation persistence, action registration and execution, and database access | [app.ts](../backend/src/app.ts), [chat routes](../backend/src/api/chat/routes.ts), [conversation service](../backend/src/services/conversations/conversation.service.ts) |
| `agent/` | Provider contract, prompt assembly, candidate prefetch, Codex process management, and event translation | [provider interface](../agent/src/providers/provider.interface.ts), [provider factory](../agent/src/providers/provider.factory.ts), [Codex provider](../agent/src/providers/codex/index.ts) |
| `mcp/` | MCP protocol and adapter from tool calls to backend HTTP requests | [MCP entry point](../mcp/src/index.ts), [server.ts](../mcp/src/server.ts), [backend client](../mcp/src/clients/backend.client.ts) |
| `scripts/`, `benchmarks/`, `artifacts/` | Live scenarios, timing comparisons, and recorded results | [Contacts evaluator](../scripts/validate-contacts-e2e.ts), [latency benchmark](../benchmarks/contacts-latency.ts) |

### Startup and request routing

[Vite configuration](../frontend/vite.config.ts) rewrites browser calls such as `/api/chat` to `/chat` at `BACKEND_URL`. [Fastify's app factory](../backend/src/app.ts) builds the Prisma client, action registry, and agent provider, then registers the route groups. [server.ts](../backend/src/server.ts) starts the listener. Tests can use the app factory with an injected database and provider.

| Backend endpoint | Purpose |
|---|---|
| `GET /health` | Check that Fastify is responding |
| `GET /agent/status` | Check the CLI executable and login status |
| `POST /chat` | Start a new turn and stream its events |
| `GET /conversations` | List saved conversations by recent activity |
| `POST /conversations/:id/confirmations/:confirmationId` | Confirm or cancel one proposal from a completed chat turn |
| `GET /conversations/:id` | Read messages, executions, and saved events |
| `GET /modules` and `GET /actions` | List modules and search action metadata |
| `POST /actions/candidates` | Retrieve a bounded set of candidate actions with input schemas |
| `GET /actions/:identifier` | Describe an action and its input and output schemas |
| `POST /actions/:identifier/execute` | Validate and execute an action |
| `GET /contacts/:id` | Read the contact profile with owner, relationships, and merged records |

### Database ownership

[Prisma schema](../backend/src/database/schema/schema.prisma) and [migrations](../backend/src/database/migrations/) describe the same SQLite database used by conversation persistence and business actions.

| Table | What it holds |
|---|---|
| `Conversation` | Title, timestamps, and the active execution claim |
| `ChatMessage` | Ordered user and assistant messages. The latest assistant text is stored in the assistant row. |
| `ChatExecution` | One execution per generated assistant message, with status, timestamps, duration, and error |
| `ActionConfirmation` | The proposal, action input, preview, decision time and outcome tied to an execution |
| `ChatExecutionEvent` | Ordered JSON events such as tool arguments, tool results, assistant text, token usage, and completion |
| `Contact`, `User` | CRM records and contact owners |
| `ContactRelationship`, `ContactActivity` | Current links between contacts and recorded business changes |

The chat trace answers “what did the agent do?” A contact record and its activity timeline answer “what changed in the CRM?” A saved reply can describe an earlier state. The Contacts page fetches the current state independently.

## How business actions are defined

[defineAction](../backend/src/registry/action.ts) takes an identifier, a name, a description, a risk category, Zod input and output schemas, and a handler. For example, [contacts.update](../backend/src/modules/crm/contacts/actions/update-contact.ts) uses catalog ID `M01.A04` and key `contacts.update`. Either identifier can be resolved by the registry.

1. The [Contacts module](../backend/src/modules/crm/contacts/index.ts) exports its 10 actions as one module definition.
2. The [registry factory](../backend/src/registry/index.ts) registers that definition. [ActionRegistry](../backend/src/registry/action-registry.ts) checks module and action identifiers and indexes them for search and lookup.
3. The [action routes](../backend/src/api/actions/routes.ts) expose the registry. On execute, the action wrapper parses the input, checks confirmation, calls the handler, and validates the returned output.
4. The [contact service](../backend/src/modules/crm/contacts/contact.service.ts) performs database operations. Contact mutations pair the record change with a corresponding activity entry in a transaction.

To add an action or module, follow this pattern. Add a Prisma migration if the data model changes, define the action schemas and handler, register the module with the factory, and exercise the action against a seeded fixture. An action registered this way is discoverable through the existing MCP and chat paths. The model selects an action, and the backend enforces its contract.

## Provider, voice, and user interface

The provider interface gives the backend an async stream of normalized events. The current factory defaults to Antigravity CLI (`agy`) and also supports Codex (`AGENT_PROVIDER=codex`). The CLI uses its existing login and receives an ephemeral turn with the application prompt and saved conversation history. Its CLI thread ID is distinct from the application conversation ID.

[ContactsView.vue](../frontend/src/views/ContactsView.vue) searches records through the existing Contacts action and uses the profile and activity APIs to display the saved data. It refreshes when opened, on a manual refresh, and when an agent run finishes while the view is open.

[useVoice.ts](../frontend/src/composables/useVoice.ts) uses browser speech recognition to place dictation into the editable draft. Sending the draft follows the text chat path. Browser text-to-speech reads assistant response text on demand or when automatic read-aloud is enabled. Recognition availability and processing depend on the browser. Ask AI persists the submitted text as a chat message.

## Design scope and limits

- The CRM uses synthetic fixtures and local SQLite. Antigravity CLI (`agy`, default) or Codex CLI supplies the live model reasoning.
- The optimized provider preloads input schemas for up to ten candidates. Larger catalogs use action search and recent context for the shortlist, with MCP discovery available when an action is missing. All 500 actions pass handler smoke tests ([actions.json](../artifacts/evaluation-results/actions.json)), and both providers have completed 100-workflow paired evaluations ([agy-benchmark-results.md](agy-benchmark-results.md), [benchmark-audit.md](benchmark-audit.md)).
- The app is configured for a local single-workspace demo. Its conversation and contact routes have no application-level user authentication or tenant isolation.
- Chat stores the actual action trace, including arguments and returned data. Treat the SQLite file and benchmark traces as workspace data.

A Company has an optional User as account manager. CompanyContact links companies and contacts with a unique company/contact pair. Both modules register actions with the shared registry. See the [Companies walkthrough](companies.md).
