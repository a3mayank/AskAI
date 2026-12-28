# M02 Companies

## Try it in chat

With the demo data seeded, send these messages in the same conversation.

1. “Create Acme Corp, link Sarah Morgan to it, and show me everyone at the company.”
2. “Who manages that account?”

The first turn finds Sarah through Contacts, creates the company, links the two records and lists members. The follow-up uses the prior turn to identify Acme. A new company starts unassigned. A linked contact and an account manager have different roles. Managers come from active CRM users.

Open **Companies**, search for Acme and check the manager and linked contacts. Open Sarah from the list and follow the company link back. To verify assignment, ask “Assign Taylor Reed as account manager for Acme Corp” and refresh the company.

## Follow the code

The [chat lifecycle](chat-lifecycle.md) covers streaming, Codex CLI, MCP and persistence. The [Companies registry](../backend/src/modules/crm/companies/index.ts) supplies the following actions.

| Catalog | Action | Result |
| --- | --- | --- |
| M02.A01 | companies.create | Saves a company |
| M02.A02 | companies.get | Reads a company |
| M02.A03 | companies.search | Finds matching companies |
| M02.A04 | companies.update | Changes company details |
| M02.A05 | companies.archive | Archives the company after review |
| M02.A06 | companies.link_contact | Adds a membership |
| M02.A07 | companies.unlink_contact | Removes a membership after review |
| M02.A08 | companies.assign_manager | Assigns an active user |
| M02.A09 | companies.merge | Transfers links and archives the source after review |
| M02.A10 | companies.list_contacts | Lists linked contacts |

The [Prisma schema](../backend/src/database/schema/schema.prisma) makes each company and contact pair unique. A contact can belong to multiple companies. Merging either side preserves shared memberships once. The [preview builder](../backend/src/modules/crm/companies/preview.ts) captures the affected state. The [confirmation service](../backend/src/services/conversations/confirmations.ts) checks for changes before applying an approval.

The [Companies view](../frontend/src/views/CompaniesView.vue) reads saved data through the [Companies service](../frontend/src/services/companies.ts). Use it to verify a write independently of the chat reply.

## Reproduce the checks

Run `bun run test:backend` for SQLite action and confirmation tests. Run `bun run eval:companies` with a signed-in Codex CLI for the two-turn check. It uses an isolated database and consumes CLI usage. The trace is saved to `artifacts/evaluation-results/companies-e2e.json`. The evaluation's Acme record exists only in that temporary database.
