# M17 Event Triggers and M18 Forms

Run the database migrations with `bun run db:deploy` before starting the normal workspace. For a temporary workspace run `bun run demo:core`. The demonstration uses synthetic contacts and local responses.

## Try the workflow in chat

1. “Find Casey Vale. Create a workflow called Buyer follow-up for Casey only. Add one task step called Call buyer. Publish in event-only mode.” Review the audience and step and approve publication. Workflows should show Listening. No task should exist yet.
2. “Create a form called Buyer intake with a required number field named Budget, key budget, minimum zero. Publish it.” Open Forms and compare the draft and published revision. Copy the form ID.
3. “Create a disabled trigger for form submissions to that form only. Require answer.budget greater than or equal to 100 and bind it to Buyer follow-up. Test with Casey and budget 100.” The preview should match without creating a task.
4. “Enable that trigger.” Review the filters and audience before approving. Check Event Triggers for the enabled configuration.
5. “Submit Buyer intake for Casey with budget 10 using request ID low. Then submit budget 100 using request ID high.” Expect two submissions, one skipped event and one queued run. The local automation worker creates one Call buyer task. Repeat the high submission with the same request ID and values to verify deduplication.
6. “Disable the trigger.” Future responses are stored without enrolling new runs. Pause the parent workflow to suspend active child runs as well.

## Where the state lives

- [Forms](../backend/src/modules/crm/forms.ts) validates the published version and stores its fields with each response. Draft edits stay private until republished. Use expectedRevision to reject stale submissions and requestId to identify retries.
- [Triggers](../backend/src/modules/crm/triggers.ts) filters form submissions, simulated inbound SMS and email, contact tag applications and contact-linked task creation. Each trigger records the event and outcome in the same transaction. Conditions use flat keys such as answer.budget. Publish a fresh workflow with eventOnly enabled before binding and enabling.
- [Workflows](../backend/src/modules/crm/automations.ts) freeze approved steps for the original audience. Each matching event starts a separate run for its eligible contact. Automation worker writes do not recursively emit events.
- [The integration test](../backend/tests/intake.test.ts) covers all twenty actions, all five event sources, validation, approval, retry behavior and stored outcomes. The [catalog](generated/catalog.json) contains exact schemas.
