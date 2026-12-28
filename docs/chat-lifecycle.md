# The full chat lifecycle

[Project README](../README.md) · [Architecture and repository map](architecture.md)

A **conversation** is a saved thread. A **turn** starts with one user message and creates one assistant message and one execution record. A turn can run several **actions**, such as searching for a contact and updating it. An **event** describes something that happened during the turn, such as an action starting or finishing.

## From Send to a saved result

```mermaid
sequenceDiagram
    actor User
    participant Vue
    participant API as Fastify
    participant DB as SQLite
    participant Agent as Codex provider
    participant CLI as Codex CLI
    participant MCP
    User->>Vue: Send a chat message
    Vue->>API: POST /api/chat via Vite
    API->>DB: Claim turn, load history, create messages and execution
    API-->>Vue: SSE conversation event with saved IDs
    API->>Agent: execute(message, history, signal)
    opt Optimized strategy
        Agent->>API: POST /actions/candidates
        API-->>Agent: Candidate actions with input schemas
    end
    Agent->>CLI: Start ephemeral turn with prompt on stdin
    CLI->>MCP: Start MCP stdio server
    loop Each business tool call
        CLI->>MCP: Call execute_action
        MCP->>API: POST /actions/:identifier/execute
        API->>DB: Run validated business action
        DB-->>API: Saved record or query result
        API-->>MCP: Action result
        MCP-->>CLI: MCP tool result
        CLI-->>Agent: JSONL tool events
        Agent-->>API: Normalized tool events
        API->>DB: Persist each event
        API-->>Vue: SSE progress
    end
    CLI-->>Agent: Assistant response and usage
    Agent-->>API: Normalized message and usage
    API->>DB: Persist response, finish execution, release claim
    API-->>Vue: SSE response, usage, and done
    Vue-->>User: Final reply and last execution step
```

### 1. Vue submits the message

[App.vue](../frontend/src/App.vue) submits the draft to [useChat.ts](../frontend/src/composables/useChat.ts). The composable adds optimistic user and assistant entries and starts a streaming request through [api.ts](../frontend/src/services/api.ts).

```json
{"message":"Change Jordan Patel's phone number to +15550101888."}
```

On a follow-up, the browser includes `conversationId`. It receives a saved conversation ID on the first turn and stores the selected ID in browser local storage. The messages themselves live in SQLite.

### 2. Fastify claims the turn and reads history

The [chat route](../backend/src/api/chat/routes.ts) validates the payload and calls [beginTurn](../backend/src/services/conversations/conversation.service.ts). That transaction creates or finds the conversation, claims its active execution, reads up to 100 prior message rows in order, and creates the new user message, assistant placeholder, and execution record. History sent to Codex contains nonempty user messages and eligible assistant replies. Assistant replies from failed, cancelled, or interrupted executions are excluded. Existing conversation history comes from the saved thread. The optional request history is used when creating a new thread.

An unknown conversation ID returns HTTP 404. A second request for a conversation with an active turn returns HTTP 409. Separate conversations have their own claims.

Fastify then starts an SSE response and sends a `conversation` event with the conversation, message, and execution IDs. Vue replaces its temporary message IDs with the saved IDs.

### 3. The provider prepares Codex

The [Codex provider](../agent/src/providers/codex/index.ts) uses the configured strategy.

- **Optimized** calls the backend for a short candidate list before starting Codex. Candidate definitions include identifiers, descriptions, risk, and input schemas. The registry contains 160 actions across sixteen CRM modules. This lets Codex call known actions directly. When prefetch fails or the needed action is outside the shortlist, the MCP discovery tools still let it search and inspect schemas.
- **Baseline** asks Codex to discover actions through MCP and look up their schemas during the turn.

The provider assembles the [application instructions](../agent/src/prompts/system.ts), saved conversation history, and current request. It starts `codex exec` with JSON output and sends the prompt through stdin. The child runs in a temporary directory with ephemeral sessions, a read-only sandbox, disabled shell and web tools, and the local Ask AI MCP configuration. Codex spawns MCP over stdin/stdout. The provider has a 180-second default timeout and cleans up the child and temporary directory.

### 4. MCP forwards requests to Fastify

The [MCP server](../mcp/src/server.ts) exposes four tools.

| MCP tool | Backend request | Why Codex uses it |
|---|---|---|
| `list_modules` | `GET /modules` | Inspect available business areas |
| `search_actions` | `GET /actions` | Find actions relevant to an intent |
| `describe_action` | `GET /actions/:identifier` | Read schemas and the confirmation requirement |
| `execute_action` | `POST /actions/:identifier/execute` | Run the selected action with parameters |

Codex supplies the action identifier and arguments. The [MCP HTTP client](../mcp/src/clients/backend.client.ts) forwards them to the backend, which resolves the action, validates parameters, enforces confirmation, executes the handler, and validates the output. MCP wraps the backend result as JSON text for Codex. Backend errors are returned as MCP tool errors with the status and error body.

### 5. Events come back through two streams

The [CLI event parser](../agent/src/providers/codex/events.ts) reads newline-delimited JSON from Codex stdout. Fastify turns the normalized events into SSE frames such as `data: {"type":"message","text":"…"}` followed by a blank line. The browser reads this stream from a POST request with `fetch`.

| SSE event | Meaning and handling |
|---|---|
| `conversation` | Supplies saved IDs to the browser at the start of the turn |
| `session` | Records the ephemeral Codex thread ID in the execution trace |
| `tool_started`, `tool_completed` | Record the action discovery or execution activity. The chat shows one current or latest step per reply. |
| `message` | Updates assistant text. If Codex emits multiple messages, the latest text is stored on the message row and earlier text remains in the event trace. |
| `usage` | Records reported input, cached input, and output tokens |
| `error` | Reports an agent execution error |
| `done` | Marks the end of the application stream and includes the turn duration and any recorded first-useful timing |

Fastify saves each normalized agent event before streaming it. At the end, it saves the final execution status and completion event and releases the active claim. The timing field `firstUsefulResponseMs` currently marks the first successful `execute_action` completion observed by the route. It can be null when no action completed and should be distinguished from time to a visible answer in the browser.

## Worked example: Update a contact

Use a synthetic contact in your local workspace. This example shows the intended tool sequence, with abbreviated payloads. Codex chooses its actual sequence from the request and action results.

1. **User request.** “Change Jordan Patel’s phone number to +15550101888.”
2. **Resolve the record.** Codex calls `execute_action` with the following arguments, using the preloaded schema or discovering it through MCP.

   ```json
   {"identifier":"contacts.search","input":{"query":"Jordan Patel"}}
   ```

   If the result uniquely matches the seeded Jordan Patel, the returned ID is `contact-003`. If two records match, the expected behavior is to ask which record to update before writing.

3. **Execute the write.** Codex calls:

   ```json
   {"identifier":"contacts.update","input":{"contactId":"contact-003","phone":"+15550101888"}}
   ```

   The [update handler](../backend/src/modules/crm/contacts/actions/update-contact.ts) requires at least one changed field. The service checks that the record is active, updates the phone and timestamp, and creates an `updated` activity entry within the same transaction.

4. **Return evidence.** The handler returns the saved contact. Codex uses the result for the reply. The tool result, reply, usage, and completion are saved on the execution trace.
5. **Verify the actual state.** Open **Contacts**, search for Jordan Patel, and select the record. The **Phone** field shows its current value and **Activity timeline** shows the update.
6. **Follow up.** Return to the same conversation and ask “What’s their phone number now?” The browser submits the saved `conversationId`. Fastify loads the earlier messages from SQLite, giving Codex context to resolve “their.” Codex can look up the current record through MCP. A browser refresh or backend restart can restore the saved thread from the same database.

## Failure, cancellation, and recovery

| Situation | What happens |
|---|---|
| Missing details or ambiguous contact | The prompt directs Codex to ask a focused question. The next turn includes the prior conversation context. |
| Invalid parameters, missing contact, or duplicate record | The backend returns a structured action error. Codex can correct its parameters or explain the result. |
| Archive or merge requires confirmation | The action wrapper returns `CONFIRMATION_REQUIRED` before calling the handler. Review the saved proposal, then click the action-specific Confirm button or Cancel. |
| One tool fails but Codex explains the failure | The tool failure is saved in the trace. The assistant turn can still complete successfully as a stream, so `done.failed` alone is not evidence that the requested business operation succeeded. |
| User presses Stop or disconnects | The browser aborts the request and Fastify signals the provider to stop. The route attempts to finalize the execution as cancelled. Actions already committed remain in the CRM. |
| Backend exits mid-turn | Saved events remain. When the lease expires, opening the conversation or starting a new turn can mark the abandoned execution interrupted and release its claim. The claim expires five minutes after creation or the last persisted agent event. |
| A later action fails after a successful write | Business transactions protect individual handlers. The system currently has no turn-wide rollback, so earlier committed writes remain visible in Contacts. |

## Where to debug a request

| Symptom | First place to look |
|---|---|
| UI cannot reach backend | Vite proxy, `BACKEND_URL`, and `GET /health` |
| No agent response | `GET /agent/status`, CLI login, and the saved execution error |
| Agent cannot find the right action | Candidate list, MCP discovery results, and registry metadata |
| Agent chose the right action but it failed | Tool arguments and the backend error in the saved trace |
| Reply claims a change and you want proof | Contacts profile and activity timeline, plus the completed tool result |
| Follow-up loses context | Check that the request has the same `conversationId` and the preceding replies were completed and saved |

The CLI shortcut `bun run agent:chat -- "Find Sarah Morgan"` is useful for isolating Codex and MCP. It can execute business actions through Fastify. It calls the provider directly, bypassing the `/chat` route and its saved conversations and SSE processing.

## Reviewing an archive or merge

1. The [Codex wrapper](../agent/src/providers/codex/index.ts) passes the active execution ID to the MCP process. Its HTTP client forwards that ID on action requests. The model has no approval tool.
2. On a validated archive or merge call, the backend saves the action key, exact normalized input and contact preview under the active execution and returns `CONFIRMATION_REQUIRED`. No CRM write has occurred for the proposed action. Repeated identical calls in the same turn produce one proposal.
3. The final SSE event supplies the cards to Vue. Reloading the conversation restores them from the execution's `confirmations` relation. The [review card](../frontend/src/components/chat/ConfirmationCard.vue) distinguishes the merge source from the retained target. Sending a new message in this thread supersedes pending proposals. A typed “yes” cannot authorize the action.
4. The browser posts only `{"decision":"confirm"}` or `{"decision":"cancel"}` to `/conversations/:id/confirmations/:confirmationId`. The [decision service](../backend/src/services/conversations/confirmations.ts) claims the saved request only when its turn completed and the conversation is idle. It uses the stored IDs and rechecks the preview inside the same transaction as the mutation and outcome. An edited or archived contact requires another preview.
5. Cancellation records a decision without changing CRM data. An approved operation executes the handler once and records the result. Repeating the same decision returns the saved result. The next turn includes the decision outcome in context. Check the Contacts activity timeline to verify the change.

To try this with disposable synthetic data, create a new contact with a unique email and ask to archive it. Refresh before choosing **Cancel**. Confirm that it remains active, then ask to archive it again, select **Confirm archive**, and search with archived records included.

For a two-turn example that combines Contacts and Companies, see the [Companies walkthrough](companies.md).
