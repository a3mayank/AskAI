import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';
import { getContact } from './contacts/contact.service.ts';
import { instant } from './availability.ts';

const action = operations('M24', 'events');
const id = z.strictObject({ eventId: name });
const attendee = id.extend({ contactId: name });
const capacity = z.int().min(1).max(10000);
const content = {
  name, description: z.string().trim().max(2000).optional(), location: z.string().trim().max(400).optional(),
  startsAt: instant, endsAt: instant,
};
const state = z.enum(['registered', 'waitlisted', 'cancelled', 'checked_in']);
const registration = z.object({ id: name, eventId: name, contactId: name, status: state, joinedAt: z.string(),
  checkedInAt: z.string().nullable(), cancelledAt: z.string().nullable() });
const summary = z.object({ id: name, name, location: z.string(), description: z.string(), startsAt: z.string(), endsAt: z.string(),
  capacity, occupied: z.int(), remaining: z.int(), waiting: z.int(), checkedIn: z.int(), updatedAt: z.string() });
const active = ['registered', 'checked_in'];
async function event(tx: Tx, eventId: string) {
  return requireRecord(await tx.groupEvent.findUnique({ where: { id: eventId } }), 'Event not found');
}
type EventRow = Awaited<ReturnType<typeof event>>;
async function totals(tx: Tx, row: EventRow) {
  const groups = await tx.eventRegistration.groupBy({ by: ['status'], where: { eventId: row.id }, _count: { _all: true } });
  const counts = new Map(groups.map(item => [item.status, item._count._all]));
  const checkedIn = counts.get('checked_in') ?? 0;
  const occupied = (counts.get('registered') ?? 0) + checkedIn;
  return { ...row, occupied, remaining: row.capacity - occupied, waiting: counts.get('waitlisted') ?? 0, checkedIn };
}
function timeRange(startsAt: Date, endsAt: Date) {
  check(startsAt.getTime() > Date.now() && startsAt < endsAt, 'Choose a future start and a later end');
}
function future(row: EventRow) {
  check(row.startsAt.getTime() > Date.now(), 'Registration and editing close when the event starts');
}
async function ensureFree(tx: Tx, row: EventRow, ids: string[]) {
  if (!ids.length) return;
  const overlap = { startsAt: { lt: row.endsAt }, endsAt: { gt: row.startsAt } };
  const other = await tx.eventRegistration.findFirst({ where: { eventId: { not: row.id }, status: { in: active },
    contactId: { in: ids }, event: overlap } });
  check(!other, 'Contact is attending an overlapping event');
  const meetings = await tx.appointment.findMany({ where: { status: 'scheduled', startsAt: overlap.startsAt,
    endsAt: { gt: new Date(row.startsAt.getTime() - 86400000) }, attendees: { some: { contactId: { in: ids } } } },
    select: { endsAt: true, bufferMinutes: true } });
  check(!meetings.some(item => item.endsAt.getTime() + item.bufferMinutes * 60000 > row.startsAt.getTime()), 'Contact has a conflicting appointment');
}
async function touch(tx: Tx, row: EventRow) {
  await tx.groupEvent.update({ where: { id: row.id, updatedAt: row.updatedAt },
    data: { updatedAt: new Date(Math.max(Date.now(), row.updatedAt.getTime() + 1)) } });
}
type Person = z.output<typeof attendee>;
async function existing(tx: Tx, data: Person) {
  return requireRecord(await tx.eventRegistration.findUnique({ where: { eventId_contactId: data } }), 'Registration not found');
}
async function enroll(tx: Tx, data: Person, mode: 'register' | 'waitlist' | 'promote') {
  const row = await event(tx, data.eventId);
  future(row);
  await getContact(tx, data.contactId, true);
  const prior = await tx.eventRegistration.findUnique({ where: { eventId_contactId: data } });
  const waiting = mode === 'waitlist';
  const status = waiting ? 'waitlisted' : 'registered';
  if (prior?.status === status && mode !== 'promote') return prior;
  if (mode === 'promote') check(prior?.status === 'waitlisted', 'Select a waitlisted contact');
  else check(!prior || prior.status === 'cancelled', 'Contact already enrolled. Promote waitlisted contacts explicitly.');
  const counts = await totals(tx, row);
  if (waiting) check(counts.remaining === 0 || counts.waiting > 0, 'A seat is available. Register directly.');
  else {
    check(counts.remaining > 0, 'Event full. Offer the waitlist.');
    check(mode === 'promote' || !counts.waiting, 'Promote existing waitlisted contacts first');
    await ensureFree(tx, row, [data.contactId]);
  }
  await touch(tx, row);
  return tx.eventRegistration.upsert({ where: { eventId_contactId: data }, create: { ...data, status },
    update: { status, cancelledAt: null, checkedInAt: null, ...(mode === 'promote' ? {} : { joinedAt: new Date() }) } });
}
export const eventsModule: BusinessModule = {
  id: 'M24', key: 'events', name: 'Events', description: 'Manage local group sessions, capacity, contact registrations, waiting lists and attendance.',
  actions: [
    action(1, 'create', 'Create event', 'Schedule a group session with capacity and explicit timezone offsets. Supply a venue or a meeting link if known.',
      z.strictObject({ ...content, capacity }), summary, async (tx, input) => {
        const startsAt = new Date(input.startsAt);
        const endsAt = new Date(input.endsAt);
        timeRange(startsAt, endsAt);
        return totals(tx, await tx.groupEvent.create({ data: { ...input, startsAt, endsAt } }));
      }),
    action(2, 'get', 'Get event details', 'Read seats, check-ins and the paginated contact roster ordered by enrollment. Filter by registration status.',
      id.extend({ ...page, status: state.optional() }), summary.extend({ registrations: z.array(registration.extend({ contactName: name })), total: z.int() }),
      async (tx, { eventId, status, offset, limit }) => {
        const row = await event(tx, eventId);
        const where = { eventId, status };
        const rows = await tx.eventRegistration.findMany({ where, skip: offset, take: limit, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }] });
        const contacts = await tx.contact.findMany({ where: { id: { in: rows.map(item => item.contactId) } }, select: { id: true, firstName: true, lastName: true } });
        const names = new Map(contacts.map(item => [item.id, [item.firstName, item.lastName].filter(Boolean).join(' ')]));
        return { ...await totals(tx, row), total: await tx.eventRegistration.count({ where }),
          registrations: rows.map(item => ({ ...item, contactName: names.get(item.contactId) ?? item.contactId })) };
      }),
    action(3, 'search', 'Search events', 'Find group events by name, location, start range or enrolled contact. Exclude cancelled registrations when filtering by contact.',
      z.strictObject({ ...page, query: name.optional(), from: instant.optional(), until: instant.optional(), contactId: name.optional() }),
      z.object({ total: z.int(), items: z.array(summary) }), async (tx, { offset, limit, query, from, until, contactId }) => {
        check(!from || !until || Date.parse(from) < Date.parse(until), 'Choose a positive range');
        const where = { OR: query ? [{ name: { contains: query } }, { location: { contains: query } }] : undefined,
          startsAt: { gte: from ? new Date(from) : undefined, lt: until ? new Date(until) : undefined },
          registrations: contactId ? { some: { contactId, status: { not: 'cancelled' } } } : undefined };
        const rows = await tx.groupEvent.findMany({ where, skip: offset, take: limit, orderBy: [{ startsAt: 'asc' }, { id: 'asc' }] });
        return { total: await tx.groupEvent.count({ where }), items: await Promise.all(rows.map(row => totals(tx, row))) };
      }),
    action(4, 'update', 'Update event details', 'Change a future session’s name, description, location or times. Recheck attendees when moving.',
      id.extend(content).partial().required({ eventId: true }), summary, async (tx, { eventId, startsAt, endsAt, ...changes }) => {
        const row = await event(tx, eventId);
        future(row);
        check(!!startsAt || !!endsAt || !!Object.keys(changes).length, 'Specify event changes');
        const times = { startsAt: startsAt ? new Date(startsAt) : row.startsAt, endsAt: endsAt ? new Date(endsAt) : row.endsAt };
        timeRange(times.startsAt, times.endsAt);
        if (startsAt || endsAt) {
          const seats = await tx.eventRegistration.findMany({ where: { eventId, status: { in: active } } });
          await ensureFree(tx, { ...row, ...times }, seats.map(item => item.contactId));
        }
        return totals(tx, await tx.groupEvent.update({ where: { id: eventId }, data: { ...changes, ...times } }));
      }),
    action(5, 'set_capacity', 'Set event capacity', 'Set a positive seat limit. Keep existing registrations and promote waitlisted people separately.',
      id.extend({ capacity }), summary, async (tx, data) => {
        const row = await event(tx, data.eventId);
        future(row);
        check(data.capacity >= (await totals(tx, row)).occupied, 'Cannot reduce capacity below occupied seats');
        return totals(tx, await tx.groupEvent.update({ where: { id: row.id }, data: { capacity: data.capacity } }));
      }),
    action(6, 'register', 'Register attendee', 'Reserve one available event seat for an active CRM contact.', attendee, registration,
      (tx, data) => enroll(tx, data, 'register')),
    action(7, 'cancel_registration', 'Cancel attendee registration', 'After confirmation release a seat or remove a waiting contact. Preserve the history.',
      attendee, registration, async (tx, data) => {
        const row = await event(tx, data.eventId);
        future(row);
        const item = await existing(tx, data);
        check(item.status === 'registered' || item.status === 'waitlisted', 'Choose a live registration');
        await touch(tx, row);
        return tx.eventRegistration.update({ where: { id: item.id }, data: { status: 'cancelled', cancelledAt: new Date() } });
      }, async (tx, data) => {
        const row = await event(tx, data.eventId);
        future(row);
        const item = await existing(tx, data);
        check(item.status === 'registered' || item.status === 'waitlisted', 'Choose a live registration');
        const person = await getContact(tx, data.contactId);
        return reviewRecord(row, 'Cancel registration', 'Cancel ' + person.firstName + ' (' + data.contactId + ') for ' + row.name +
          ' on ' + row.startsAt.toISOString() + '?', 'Cancel registration', 'Registration cancelled.', [item.id, data.contactId]);
      }),
    action(8, 'waitlist', 'Add attendee to waitlist', 'Join the waiting list when the session is full or a queue exists. No seat is consumed.',
      attendee, registration, (tx, data) => enroll(tx, data, 'waitlist')),
    action(9, 'promote', 'Promote waitlisted attendee', 'Move a selected waiting contact into a free seat after conflict checks.',
      attendee, registration, (tx, data) => enroll(tx, data, 'promote')),
    action(10, 'check_in', 'Check in attendee', 'Record attendance for a registered contact during the session. Repeated scans reuse the original timestamp.',
      attendee, registration, async (tx, data) => {
        const row = await event(tx, data.eventId);
        const item = await existing(tx, data);
        if (item.status === 'checked_in') return item;
        const now = new Date();
        check(now >= row.startsAt && now < row.endsAt, 'Check in during the event');
        check(item.status === 'registered', 'Only registered contacts can check in');
        await getContact(tx, data.contactId, true);
        await touch(tx, row);
        return tx.eventRegistration.update({ where: { id: item.id }, data: { status: 'checked_in', checkedInAt: now } });
      }),
  ],
};
