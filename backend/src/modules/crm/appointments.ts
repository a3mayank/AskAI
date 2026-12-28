import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';
import { instant, schedule } from './availability.ts';

const action = operations('M21', 'appointments');
const id = z.strictObject({ appointmentId: name });
const person = id.extend({ contactId: name });
const status = z.enum(['scheduled', 'cancelled', 'completed']);
const include = { attendees: { orderBy: { contactId: 'asc' as const } } };
const details = z.object({ id: name, title: name, calendarId: name, hostId: name, status, startsAt: z.string(), endsAt: z.string(),
  bufferMinutes: z.int(), updatedAt: z.string(), attendees: z.array(z.object({ contactId: name, noShow: z.boolean() })) });
async function load(tx: Tx, appointmentId: string, editing = false) {
  const row = requireRecord(await tx.appointment.findUnique({ where: { id: appointmentId }, include }), 'Appointment not found');
  check(!editing || row.status === 'scheduled', 'Choose a scheduled appointment');
  return row;
}
type RecordRow = Awaited<ReturnType<typeof load>>;
function update(tx: Tx, row: RecordRow, changes: Partial<Pick<RecordRow, 'status' | 'hostId' | 'startsAt' | 'endsAt' | 'bufferMinutes'>>) {
  return tx.appointment.update({ where: { id: row.id, updatedAt: row.updatedAt, status: 'scheduled' },
    data: { ...changes, updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) }, include });
}
function future(row: RecordRow) {
  check(row.startsAt.getTime() > Date.now(), 'This meeting has already started');
}
async function available(tx: Tx, calendarId: string, startsAt: string, contactIds: string[], hostId?: string, excludeId?: string) {
  const plan = await schedule(tx, calendarId, hostId, contactIds, excludeId);
  const slot = plan.conflicts(Date.parse(startsAt));
  check(slot.available && !!plan.host, slot.reasons.join('; '));
  return { startsAt: slot.startsAt, endsAt: slot.endsAt, bufferMinutes: plan.row.bufferMinutes, hostId: plan.host };
}
function member(row: RecordRow, contactId: string) {
  return requireRecord(row.attendees.find(item => item.contactId === contactId) ?? null, 'Contact is not attending');
}
export const appointmentsModule: BusinessModule = {
  id: 'M21', key: 'appointments', name: 'Appointments', description: 'Book local CRM meetings, manage attendees and record outcomes.',
  actions: [
    action(1, 'create', 'Create appointment', 'Book a free slot in an active calendar. Supply contacts and a start with explicit UTC offset. Use the calendar host unless overridden.',
      z.strictObject({ calendarId: name, title: name, startsAt: instant, hostId: name.optional(), contactIds: z.array(name).min(1).max(50) }),
      details, async (tx, data) => {
        const { calendarId, contactIds, title } = data;
        check(new Set(contactIds).size === contactIds.length, 'Provide distinct attendees');
        for (const contactId of contactIds) await getContact(tx, contactId, true);
        const slot = await available(tx, calendarId, data.startsAt, contactIds, data.hostId);
        return tx.appointment.create({ data: { calendarId, title, ...slot,
          attendees: { create: contactIds.map(contactId => ({ contactId })) } }, include });
      }),
    action(2, 'get', 'Get appointment details', 'Read one meeting, host, attendees and no-shows.', id, details,
      (tx, input) => load(tx, input.appointmentId)),
    action(3, 'search', 'Search appointments', 'Filter meetings by calendar, host, contact, title, status or start range. The upper bound is exclusive.',
      z.strictObject({ ...page, query: name.optional(), status: status.optional(), calendarId: name.optional(), hostId: name.optional(),
        contactId: name.optional(), from: instant.optional(), until: instant.optional() }),
      z.object({ total: z.int(), items: z.array(details) }), async (tx, { limit, offset, query, contactId, from, until, ...filters }) => {
        check(!from || !until || Date.parse(from) < Date.parse(until), 'Choose a positive search range');
        const where = { ...filters, title: { contains: query }, attendees: contactId ? { some: { contactId } } : undefined,
          startsAt: { gte: from ? new Date(from) : undefined, lt: until ? new Date(until) : undefined } };
        return { total: await tx.appointment.count({ where }), items: await tx.appointment.findMany({ where, include,
          orderBy: [{ startsAt: 'asc' }, { id: 'asc' }], skip: offset, take: limit }) };
      }),
    action(4, 'reschedule', 'Reschedule appointment', 'Move a future scheduled meeting using current duration, working hours and buffer.',
      id.extend({ startsAt: instant }), details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        future(row);
        const slot = await available(tx, row.calendarId, input.startsAt, row.attendees.map(a => a.contactId), row.hostId, row.id);
        return update(tx, row, slot);
      }),
    action(5, 'cancel', 'Cancel appointment', 'Release a scheduled meeting after confirmation. Keep its history.', id, details,
      async (tx, input) => update(tx, await load(tx, input.appointmentId, true), { status: 'cancelled' }),
      async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        return reviewRecord({ ...row, name: row.title }, 'Cancel appointment', 'Cancel ' + row.title + ' at ' + row.startsAt.toISOString() + '?',
          'Cancel appointment', row.title + ' cancelled.', row.attendees.map(a => a.contactId));
      }),
    action(6, 'assign_host', 'Assign appointment host', 'Change the host for this future meeting only. Check other calendars for conflicts.',
      id.extend({ hostId: name }), details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        future(row);
        const plan = await schedule(tx, row.calendarId, input.hostId, [], row.id);
        const result = plan.conflicts(row.startsAt.getTime(), (row.endsAt.getTime() - row.startsAt.getTime()) / 60000, row.bufferMinutes);
        check(result.available, result.reasons.join('; '));
        return update(tx, row, { hostId: input.hostId });
      }),
    action(7, 'add_attendee', 'Add appointment attendee', 'Add one active contact to a future meeting after checking other bookings.',
      person, details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        future(row);
        check(row.attendees.length < 50 && !row.attendees.some(a => a.contactId === input.contactId), 'Attendee already added or meeting full');
        await getContact(tx, input.contactId, true);
        const plan = await schedule(tx, row.calendarId, row.hostId, [input.contactId], row.id);
        const result = plan.conflicts(row.startsAt.getTime(), (row.endsAt.getTime() - row.startsAt.getTime()) / 60000, row.bufferMinutes);
        check(result.available, result.reasons.join('; '));
        await tx.appointmentAttendee.create({ data: input });
        return update(tx, row, {});
      }),
    action(8, 'remove_attendee', 'Remove appointment attendee', 'After confirmation remove one contact. Keep at least one attendee.',
      person, details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        future(row);
        member(row, input.contactId);
        check(row.attendees.length > 1, 'Cancel the meeting to remove the last attendee');
        await tx.appointmentAttendee.delete({ where: { appointmentId_contactId: input } });
        return update(tx, row, {});
      }, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        future(row);
        member(row, input.contactId);
        check(row.attendees.length > 1, 'Cancel the meeting to remove the last attendee');
        const contact = await getContact(tx, input.contactId);
        return reviewRecord({ ...row, name: row.title }, 'Remove attendee',
          'Remove ' + [contact.firstName, contact.lastName].filter(Boolean).join(' ') + ' from ' + row.title + '?',
          'Remove attendee', 'Attendee removed.', [input.contactId]);
      }),
    action(9, 'mark_no_show', 'Mark attendee no-show', 'Record a missing attendee after a scheduled meeting begins.',
      person, details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        check(row.startsAt.getTime() <= Date.now(), 'Wait until the meeting starts');
        member(row, input.contactId);
        await tx.appointmentAttendee.update({ where: { appointmentId_contactId: input }, data: { noShow: true } });
        return update(tx, row, {});
      }),
    action(10, 'complete', 'Mark appointment completed', 'Complete a scheduled meeting once its end time has passed.',
      id, details, async (tx, input) => {
        const row = await load(tx, input.appointmentId, true);
        check(row.endsAt.getTime() <= Date.now(), 'Meeting has not ended');
        return update(tx, row, { status: 'completed' });
      }),
  ],
};

