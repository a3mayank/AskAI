# Surveys and Calendars

Run `bun run demo:core --scheduling` for a fresh temporary workspace. Follow the printed link. Ctrl+C removes the demo database.

## Survey walkthrough

Open Surveys and select Customer experience. Three contacts submitted a response. One answered no and finished early. Two rated the experience 4 and 5. The average is 4.5 because only two respondents reached the rating question.

Try these prompts in chat, then refresh Surveys.

1. “Create a draft survey named Onboarding with a required yes/no question called Finished setup, key setup, and a required rating question called Ease of setup, key ease.”
2. “If setup is false, finish the survey immediately. Otherwise continue to the rating. Show me the definition.”
3. “Publish it and submit a simulated response for the first demo contact who did not finish setup, using request ID setup-demo-1.” Supply an exact contact ID if prompted.
4. “Summarize Onboarding. How many people rated setup?” Expect one response and zero ratings.

Draft question keys must be unique. Branches can only jump forward or finish. Publication freezes the questions. Reuse the same request ID for identical retries. Closing requires approval and preserves the summary. See [survey handlers](../backend/src/modules/crm/surveys.ts).

## Calendar walkthrough

Open Calendars and select Discovery calls. Verify Asia/Kolkata, 45-minute appointments and a 10-minute buffer. Ask “Change Discovery calls to 30 minutes with a 5 minute buffer. Keep its timezone.” Refresh and verify both changes. Archive requires confirmation. Include archived records to inspect retired calendars.

Host assignment uses an active local user ID. Visibility is a local CRM setting. The calendar stores configuration. Booking and availability belong to subsequent modules. See [calendar handlers](../backend/src/modules/crm/calendars.ts) and [integration tests](../backend/tests/surveys-calendars.test.ts).
