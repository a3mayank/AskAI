import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { rm } from 'node:fs/promises';
import { testDatabase } from './helpers/database.ts';
import { createActionRegistry } from '../src/registry/index.ts';

async function setup(context: TestContext) {
  const { directory, db } = await testDatabase();
  context.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  const registry = createActionRegistry();
  const run = (key: string, input: unknown, confirmed = false) => registry.get(key).execute(input, { db, confirmed });
  const people = await Promise.all(['Ava', 'Ben'].map(firstName => db.contact.create({ data: { firstName } })));
  const hosts = await Promise.all(['Lee', 'Ray'].map(name => db.user.create({ data: { name, email: name + '@example.test' } })));
  const calendar = await db.bookingCalendar.create({ data: { name: 'Intro', timezone: 'Asia/Kolkata', bufferMinutes: 10, hostId: hosts[0]!.id } });
  const calendarId = calendar.id;
  const localDate = new Date(Date.now() + 4 * 86400000).toISOString().slice(0, 10);
  const weekday = new Date(localDate).getUTCDay() || 7;
  const window = { weekday, start: '09:00', end: '13:00' };
  await run('availability.set_weekly', { calendarId, weekly: [window] });
  const at = (time: string) => localDate + 'T' + time + ':00+05:30';
  const booking = { calendarId, startsAt: at('09:00'), title: 'Consultation', contactIds: [people[0]!.id] };
  return { db, run, calendarId, people, hosts, localDate, window, at, booking };
}

test('M22 enforces local hours, overrides, blocks, notice and horizon on discovery and booking', async t => {
  const { run, calendarId, localDate, window, at, booking } = await setup(t);
  const key = { calendarId };
  const available = async (time: string) => (await run('availability.check_conflicts', { ...key, startsAt: at(time) }) as { available: boolean }).available;
  await assert.rejects(run('availability.set_weekly', { ...key, weekly: [window, window] }));
  assert.equal(await available('09:00'), true);
  assert.equal(await available('12:31'), false);
  const override = await run('availability.add_override', { ...key, localDate, hours: [] }) as { id: string };
  await assert.rejects(run('appointments.create', booking));
  await run('availability.remove_override', { ...key, exceptionId: override.id });
  const block = await run('availability.block', { ...key, startsAt: at('09:15'), endsAt: at('10:00') }) as { id: string };
  const list = await run('availability.get', key) as { items: { exceptions: unknown[] }[] };
  assert.equal(list.items[0]?.exceptions.length, 1);
  const slots = await run('availability.find_slots', { ...key, from: at('09:00'), until: at('10:30') }) as { items: { startsAt: string }[] };
  assert.deepEqual(slots.items.map(item => item.startsAt), [new Date(at('10:00')).toISOString()]);
  await assert.rejects(run('availability.remove_override', { ...key, exceptionId: block.id }));
  await run('availability.unblock', { ...key, exceptionId: block.id });
  await run('availability.set_notice', { ...key, noticeMinutes: 8000 });
  assert.equal(await available('09:00'), false);
  await run('availability.set_notice', { ...key, noticeMinutes: 0 });
  await run('availability.set_horizon', { ...key, horizonDays: 1 });
  assert.equal(await available('09:00'), false);
  await run('availability.set_horizon', { ...key, horizonDays: 30 });
  assert.equal(await available('09:00'), true);
});

test('M21 prevents overlaps and protects meeting changes, attendee outcomes and final states', async t => {
  const { db, run, booking, at, hosts, people } = await setup(t);
  const { id: appointmentId } = await run('appointments.create', booking) as { id: string };
  const key = { appointmentId };
  const person = { ...key, contactId: people[1]!.id };
  await assert.rejects(run('appointments.create', { ...booking, startsAt: at('09:35') }));
  await assert.rejects(run('appointments.mark_no_show', { ...key, contactId: people[0]!.id }));
  await assert.rejects(run('appointments.complete', key));
  await run('appointments.assign_host', { ...key, hostId: hosts[1]!.id });
  await run('appointments.add_attendee', person);
  await assert.rejects(run('appointments.add_attendee', person));
  await assert.rejects(run('appointments.remove_attendee', person), { code: 'CONFIRMATION_REQUIRED' });
  await run('appointments.remove_attendee', person, true);
  await assert.rejects(run('appointments.remove_attendee', { ...key, contactId: people[0]!.id }, true));
  await run('appointments.reschedule', { ...key, startsAt: at('10:00') });
  const result = await run('appointments.get', key) as { startsAt: string; hostId: string };
  assert.equal(result.startsAt, new Date(at('10:00')).toISOString());
  assert.equal(result.hostId, hosts[1]!.id);
  const again = await run('appointments.create', booking) as { id: string };
  await assert.rejects(run('appointments.cancel', { appointmentId: again.id }), { code: 'CONFIRMATION_REQUIRED' });
  await run('appointments.cancel', { appointmentId: again.id }, true);
  assert.equal((await run('appointments.search', { status: 'scheduled', contactId: people[0]!.id }) as { total: number }).total, 1);
  await db.appointment.update({ where: { id: appointmentId }, data: { startsAt: new Date(Date.now() - 3600000), endsAt: new Date(Date.now() - 1800000) } });
  await run('appointments.mark_no_show', { ...key, contactId: people[0]!.id });
  await run('appointments.complete', key);
  assert.equal((await db.appointmentAttendee.findFirstOrThrow({ where: key })).noShow, true);
  await assert.rejects(run('appointments.reschedule', { ...key, startsAt: at('11:00') }));
});


test('M21–M22 respect shared hosts and attendees across calendars and release cancelled slots', async t => {
  const { db, run, booking, window, hosts, people, at } = await setup(t);
  const { id: calendarId } = await db.bookingCalendar.create({ data: {
    name: 'Second calendar', timezone: 'Asia/Kolkata', hostId: hosts[1]!.id,
  } });
  await run('availability.set_weekly', { calendarId, weekly: [window] });
  const original = await run('appointments.create', booking) as { id: string };
  const other = { ...booking, calendarId, contactIds: [people[1]!.id] };
  await assert.rejects(run('appointments.create', { ...other, hostId: hosts[0]!.id }));
  await assert.rejects(run('appointments.create', { ...booking, calendarId }));
  const second = await run('appointments.create', other) as { id: string };
  await assert.rejects(run('appointments.assign_host', { appointmentId: second.id, hostId: hosts[0]!.id }));
  await assert.rejects(run('appointments.add_attendee', { appointmentId: second.id, contactId: people[0]!.id }));
  await assert.rejects(run('appointments.reschedule', { appointmentId: original.id, startsAt: at('19:00') }));
  await run('appointments.cancel', { appointmentId: original.id }, true);
  await run('appointments.create', booking);
  assert.equal(await db.appointment.count({ where: { status: 'scheduled' } }), 2);
});
