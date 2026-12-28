import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, type Tx } from './operations.ts';

const action = operations('M22', 'availability');
const id = z.strictObject({ calendarId: name });
export const instant = z.iso.datetime({ offset: true }).refine(value => new Date(value).getTime() % 60000 === 0,
  'Use whole minutes and specify UTC or an explicit offset');
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const interval = z.strictObject({ start: clock, end: z.union([clock, z.literal('24:00')]) });
const hours = z.array(interval).max(12);
const weekly = z.array(interval.extend({ weekday: z.int().min(1).max(7).describe('Monday 1 to Sunday 7') })).max(84);
const noticeMinutes = z.int().min(0).max(525600);
const horizonDays = z.int().min(1).max(365);
const config = z.object({ calendarId: name, weekly, noticeMinutes, horizonDays });
const exception = z.object({ id: name, calendarId: name, localDate: z.string().nullable(), hours: hours.nullable(),
  startsAt: z.string().nullable(), endsAt: z.string().nullable(), reason: z.string().nullable() });
const options = { hostId: name.optional(), contactIds: z.array(name).max(50).default([]) };
const minute = 60000;
const day = 1440 * minute;
type Window = z.output<typeof interval>;
function validate(windows: Window[]) {
  const sorted = [...windows].sort((a,b) => a.start.localeCompare(b.start));
  for (const [i, item] of sorted.entries()) {
    check(item.start < item.end && (!i || sorted[i - 1]!.end <= item.start), 'Use non-overlapping ranges within one day');
  }
}
async function calendar(tx: Tx, calendarId: string) {
  return requireRecord(await tx.bookingCalendar.findFirst({ where: { id: calendarId, archivedAt: null } }), 'Active calendar not found');
}
async function settings(tx: Tx, calendarId: string) {
  const row = await tx.schedulingPolicy.findUnique({ where: { calendarId } });
  return row ? config.parse(row) : { calendarId, weekly: [], noticeMinutes: 0, horizonDays: 90 };
}
async function save(tx: Tx, calendarId: string, changes: Partial<Omit<z.output<typeof config>, 'calendarId'>>) {
  await calendar(tx, calendarId);
  const data = { ...await settings(tx, calendarId), ...changes };
  check(data.noticeMinutes < data.horizonDays * 1440, 'Notice must be shorter than the booking horizon');
  return tx.schedulingPolicy.upsert({ where: { calendarId }, create: data, update: changes });
}
async function remove(tx: Tx, calendarId: string, exceptionId: string, block: boolean) {
  await calendar(tx, calendarId);
  const row = requireRecord(await tx.scheduleException.findFirst({ where: { id: exceptionId, calendarId,
    localDate: block ? null : { not: null } } }), 'Matching schedule exception not found');
  return tx.scheduleException.delete({ where: { id: row.id } });
}
function localClock(timezone: string) {
  const format = new Intl.DateTimeFormat('en-GB', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
  return (ms: number) => {
    const parts = Object.fromEntries(format.formatToParts(ms).map(part => [part.type, part.value]));
    const date = [parts.year, parts.month, parts.day].join('-');
    const time = parts.hour + ':' + parts.minute;
    const wall = Date.parse(date + 'T' + time + ':00Z');
    return { date, time, wall, weekday: new Date(wall).getUTCDay() || 7 };
  };
}
export async function schedule(tx: Tx, calendarId: string, hostId?: string, contactIds: string[] = [], excludeId?: string) {
  const row = await calendar(tx, calendarId);
  const host = hostId ?? row.hostId;
  if (host) requireRecord(await tx.user.findFirst({ where: { id: host, active: true } }), 'Host is missing or inactive');
  const policy = await settings(tx, calendarId);
  const exceptions = await tx.scheduleException.findMany({ where: { calendarId } });
  const overrides = new Map(exceptions.flatMap(item => item.localDate ? [[item.localDate, hours.parse(item.hours)] as const] : []));
  const blocks = exceptions.filter(item => item.startsAt && item.endsAt);
  const now = Date.now();
  const sessions = contactIds.length ? await tx.groupEvent.findMany({ where: {
    endsAt: { gt: new Date(now) }, startsAt: { lt: new Date(now + (policy.horizonDays + 2) * day) },
    registrations: { some: { contactId: { in: contactIds }, status: { in: ['registered', 'checked_in'] } } },
  }, select: { startsAt: true, endsAt: true } }) : [];
  const busy = await tx.appointment.findMany({ where: {
    id: excludeId ? { not: excludeId } : undefined, status: 'scheduled',
    endsAt: { gt: new Date(now - day) }, startsAt: { lt: new Date(now + (policy.horizonDays + 2) * day) },
    OR: [{ calendarId }, ...(host ? [{ hostId: host }] : []), { attendees: { some: { contactId: { in: contactIds } } } }],
  } });
  const local = localClock(row.timezone);
  function conflicts(start: number, duration = row.durationMinutes, buffer = row.bufferMinutes) {
    const end = start + duration * minute;
    const reasons: string[] = [];
    if (!host) reasons.push('Assign an active host');
    if (start < now + policy.noticeMinutes * minute) reasons.push('Insufficient notice');
    if (start > now + policy.horizonDays * day) reasons.push('Beyond booking horizon');
    const first = local(start);
    const last = local(end - minute);
    const windows = overrides.get(first.date) ?? policy.weekly.filter(range => range.weekday === first.weekday);
    if (first.date !== last.date || last.wall - first.wall !== (duration - 1) * minute ||
      !windows.some(range => range.start <= first.time && last.time < range.end)) reasons.push('Outside working hours or crosses a clock change');
    if (blocks.some(block => start < block.endsAt!.getTime() && end > block.startsAt!.getTime())) reasons.push('Blocked time');
    if (sessions.some(item => start < item.endsAt.getTime() && end + buffer * minute > item.startsAt.getTime())) {
      reasons.push('Attendee has a group event');
    }
    if (busy.some(item => start < item.endsAt.getTime() + item.bufferMinutes * minute &&
        end + buffer * minute > item.startsAt.getTime())) reasons.push('Calendar, host or attendee already booked');
    return { available: reasons.length === 0, reasons, startsAt: new Date(start), endsAt: new Date(end) };
  }
  return { row, host, conflicts, local };
}
const slot = z.object({ available: z.boolean(), reasons: z.array(name), startsAt: z.string(), endsAt: z.string() });
export const availabilityModule: BusinessModule = {
  id: 'M22', key: 'availability', name: 'Availability', description: 'Calendar working hours, date overrides, blocks and scheduling constraints.',
  actions: [
    action(1, 'set_weekly', 'Set weekly working hours', 'Replace all hours in calendar local time. Use ISO weekday 1 Monday to 7 Sunday and HH:mm times. Unlisted days are closed.',
      id.extend({ weekly }), config, (tx, input) => {
        for (let day = 1; day <= 7; day++) validate(input.weekly.filter(range => range.weekday === day));
        return save(tx, input.calendarId, { weekly: input.weekly });
      }),
    action(2, 'get', 'Get weekly working hours', 'Read local hours, timezone, notice, horizon, overrides and blocked ranges. Omit calendarId for a directory.',
      z.strictObject({ ...page, calendarId: name.optional() }), z.object({ total: z.int(), items: z.array(config.extend({
        name, timezone: name, exceptions: z.array(exception),
      })) }), async (tx, input) => {
        const where = { id: input.calendarId, archivedAt: null };
        const rows = await tx.bookingCalendar.findMany({ where, orderBy: [{ name: 'asc' }, { id: 'asc' }], take: input.limit, skip: input.offset });
        return { total: await tx.bookingCalendar.count({ where }), items: await Promise.all(rows.map(async row => ({
          ...await settings(tx, row.id), name: row.name, timezone: row.timezone,
          exceptions: await tx.scheduleException.findMany({ where: { calendarId: row.id }, orderBy: { id: 'asc' } }),
        }))) };
      }),
    action(3, 'add_override', 'Add date-specific availability', 'Replace weekly windows on a local YYYY-MM-DD date. Empty hours close the day.',
      id.extend({ localDate: z.iso.date(), hours }), exception, async (tx, input) => {
        await calendar(tx, input.calendarId);
        validate(input.hours);
        return tx.scheduleException.upsert({ where: { calendarId_localDate: { calendarId: input.calendarId, localDate: input.localDate } },
          create: input, update: { hours: input.hours } });
      }),
    action(4, 'remove_override', 'Remove date-specific availability', 'Restore weekly hours using the exception ID.',
      id.extend({ exceptionId: name }), exception, (tx, data) => remove(tx, data.calendarId, data.exceptionId, false)),
    action(5, 'block', 'Block time range', 'Exclude a time interval from new bookings. Existing appointments stay booked.',
      id.extend({ startsAt: instant, endsAt: instant, reason: name.optional() }), exception, async (tx, input) => {
        await calendar(tx, input.calendarId);
        const startsAt = new Date(input.startsAt);
        const endsAt = new Date(input.endsAt);
        check(startsAt < endsAt, 'Block must end after it starts');
        return tx.scheduleException.create({ data: { ...input, startsAt, endsAt } });
      }),
    action(6, 'unblock', 'Remove time block', 'Delete a block by its exception ID.',
      id.extend({ exceptionId: name }), exception, (tx, data) => remove(tx, data.calendarId, data.exceptionId, true)),
    action(7, 'set_notice', 'Set minimum booking notice', 'Set minimum lead time in minutes. Zero permits immediate booking.',
      id.extend({ noticeMinutes }), config, (tx, data) => save(tx, data.calendarId, { noticeMinutes: data.noticeMinutes })),
    action(8, 'set_horizon', 'Set maximum booking horizon', 'Limit booking starts to the next 1–365 days.',
      id.extend({ horizonDays }), config, (tx, data) => save(tx, data.calendarId, { horizonDays: data.horizonDays })),
    action(9, 'find_slots', 'Find available slots', 'Search up to seven days with explicit timezone offsets. Returns UTC times for the selected host and contacts.',
      id.extend({ ...options, from: instant, until: instant, intervalMinutes: z.int().min(1).max(1440).default(15), limit: page.limit }),
      z.object({ timezone: name, items: z.array(slot) }), async (tx, data) => {
        const plan = await schedule(tx, data.calendarId, data.hostId, data.contactIds);
        check(!!plan.host, 'Choose an active host');
        const from = Date.parse(data.from);
        const until = Date.parse(data.until);
        check(until > from && until - from <= 7 * day, 'Choose a positive range up to seven days');
        const items = [];
        for (let time = from; time < until && items.length < data.limit; time += data.intervalMinutes * minute) {
          const candidate = plan.conflicts(time);
          if (candidate.available && candidate.endsAt.getTime() <= until) items.push(candidate);
        }
        return { timezone: plan.row.timezone, items };
      }),
    action(10, 'check_conflicts', 'Check scheduling conflicts', 'Check a proposed start against calendar rules, host, contacts and buffers.',
      id.extend({ ...options, startsAt: instant }), slot, async (tx, data) =>
        (await schedule(tx, data.calendarId, data.hostId, data.contactIds)).conflicts(Date.parse(data.startsAt))),
  ],
};

