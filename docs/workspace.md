# Courses through Reports

Run `bun run db:generate` and `bun run db:deploy` before starting the app. The migration adds WorkspaceRecord and its index. The User, Contact, MediaFile and SalesOrder tables supply shared data. Each new module validates its own payload with Zod before a transaction commits.

## Follow one record through chat

Invite an instructor with a synthetic email, then ask for a course with two sections. Use the IDs from the saved records to assign the instructor and add a lesson. Approve publication, enroll an existing contact and ask for progress. Record completion with the configured evidence and request a certificate. Open the module on the right to verify the persisted record.

- **Courses, Lessons and Enrollments** use stable section IDs. Course prerequisites require certificates. A future lesson release blocks completion. Suspended, expired and revoked enrollments block new credit. Lesson media links protect files against deletion.
- **Communities and Memberships** store channels, rosters, threads, moderation and grants. Check a contact's plan access with a resource ID. Granting plan eligibility and joining a community or enrolling are distinct actions.
- **Reviews and Business Listings** simulate sending invitations, receiving ratings, replying and publishing directory profiles. Change a published address and inspect the pending draft beside the prior snapshot.
- **Support Tickets, Users and Teams** share platform user IDs. Assign an issue to an active member, inspect team workload, resolve the issue and check workload again. SLA deadlines start at ticket creation. Role permissions are simulated account data. Team strategy records the selected policy for future assignments.
- **Reports** count contacts, submitted orders, tickets, enrollments or reviews. Date ranges include the start and exclude the end. Compare periods or export grouped counts as CSV. The local worker stores the latest simulated delivery and combines missed intervals into one snapshot. It sends no external email.

[Workflow fixtures](../backend/tests/workspace.test.ts) exercise M40–M50 through the action registry with disposable databases and explicit confirmation for reviewed operations.
