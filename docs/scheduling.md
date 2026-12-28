# Appointments and Availability

Run `bun run demo:core --scheduling` for a temporary calendar, a host, three contacts and a scheduled Discovery call. Stop with Ctrl+C to clean up.

## Verify the flow

1. Open Appointments in the right sidebar. Find Discovery call and inspect its 45-minute time range and 10-minute buffer. Appointment times use the browser time zone.
2. Open Availability. The Discovery calls calendar works Monday through Friday, 09:00–17:00 Asia/Kolkata. The page shows possible starts at 15-minute intervals over seven days. These alternatives can overlap each other. Each booking checks current conflicts again.
3. Ask in chat “Find the next three open slots on Discovery calls after the existing meeting. Show India times.” Then “Move the Discovery call to the second option.” Check Appointments after the turn.
4. “Block that calendar for the whole of next Friday.” Verify the local date and time zone before changing hours. A closed date override replaces all weekly windows on that date. Existing meetings keep their original times.
5. “Cancel the Discovery call.” Review the meeting time and choose cancel on the approval card to keep the meeting. Ask again and approve to release the slot. Filter the appointment list by status to check the history.

## Rules

- New calendars start closed until working hours are set. Set an active host on the calendar or supply one for the booking. Use active contact IDs. Local weekly ranges use Monday 1 through Sunday 7. Supply explicit offsets or UTC for appointment instants and blocks.
- Date overrides replace that day’s weekly hours. A block takes precedence over both. Notice and horizon restrict start times. Booking checks exclude meetings on the same calendar, meetings sharing a host and meetings sharing attendees. Each booking stores its own duration and buffer. Rescheduling uses the current calendar settings.
- Cancellation and removing an attendee require confirmation. At least one contact must remain. No-shows can be recorded after the start and completion after the end. Final records remain searchable.
- This workspace simulates CRM appointments locally. External calendar synchronization and invitations are outside these actions.

[Appointment actions](../backend/src/modules/crm/appointments.ts) · [Availability rules](../backend/src/modules/crm/availability.ts) · [Integration tests](../backend/tests/scheduling.test.ts)
