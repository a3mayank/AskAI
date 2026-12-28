# Booking Pages and Events

Start `bun run demo:core --events` and follow the local link. This demo builds a separate SQLite database and removes it on Ctrl+C. Viewing seeded data needs no model call. Live chat uses the connected CLI.

## M23 · Booking Pages

Open Booking Pages in the right sidebar. Select Meet the team and check the required work email field. The demo starts with a draft.

1. Ask “Set the confirmation message for Meet the team to Thanks for joining us. Keep the redirect empty.”
2. Ask “Publish Meet the team.” Review the page, fields, destination and calendar. Approve only the expected configuration.
3. Click Refresh on Booking Pages and open the local preview. Verify that the displayed slots match the calendar time zone. In the demo, the frontend proxies `/api/booking/meet-the-team` to the API’s `/booking/meet-the-team`.
4. Ask “Unpublish Meet the team.” Reload the visitor URL and expect HTTP 404. Edit the draft and republish to make the revision visible.

A page needs a public, active calendar and active host. A private or archived calendar hides the visitor preview even when the page record is published. The preview shows sample availability and disabled intake fields. It does not collect personal data, create a reservation, send a message or follow an external redirect. Use Appointments to book time. The local workspace is a synthetic CRM, not an internet-facing service.

## M24 · Events

Open Events and select Product workshop. Two contacts occupy two seats, and one contact is waiting. Filter the roster by status. The view displays the browser’s time zone.

1. Ask “Show the Product workshop roster. Increase capacity to three.” Check for one free seat and one waiting contact.
2. Ask “Promote the waiting contact for Product workshop.” Expect three occupied seats. A direct registration cannot bypass the waiting list.
3. Ask “Cancel the registration for the contact you just promoted.” Confirm the event, time and contact before approving. The cancelled record stays in the roster and a seat becomes available.
4. Check in registered contacts during the event. Repeated scans preserve the initial timestamp. Registration and editing close at the start.

Events are independent group sessions. Registrations reference CRM contacts. The scheduler checks attendee conflicts in both directions between scheduled appointments and registered sessions. Waiting and cancelled contacts do not reserve time. The system simulates enrollment locally without delivering invitations.

## Code and tests

[Booking page actions](../backend/src/modules/crm/booking-pages.ts) · [Visitor preview](../backend/src/api/booking-preview.ts) · [Event actions](../backend/src/modules/crm/events.ts) · [Integration tests](../backend/tests/booking-events.test.ts)

The release check runs isolated database tests for all twenty handlers, including duplicate registrations, private previews, unsafe redirects, seat limits, approvals and check-ins. It also builds both Vue views. Live chat task quality is evaluated separately.
