import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M20', 'calendars');
const id = z.strictObject({ calendarId: name });
const timezone = name.describe('IANA timezone such as Asia/Kolkata').refine(zone => {
  try {
    return !/^[+-]/.test(zone) && !!new Intl.DateTimeFormat('en', { timeZone: zone }).resolvedOptions().timeZone;
  } catch { return false; }
}, 'Use a valid IANA timezone');
const durationMinutes = z.int().min(1).max(1440);
const bufferMinutes = z.int().min(0).max(1440);
const visibility = z.enum(['private', 'team', 'public']);
const description = z.string().trim().max(2000);
const details = z.object({ id: name, name, description, timezone, durationMinutes, bufferMinutes, visibility,
  hostId: name.nullable(), archivedAt: z.string().nullable(), updatedAt: z.string() });
async function get(tx: Tx, calendarId: string, active = false) {
  const row = requireRecord(await tx.bookingCalendar.findUnique({ where: { id: calendarId } }), 'Calendar not found');
  check(!active || !row.archivedAt, 'Archived calendars cannot be edited');
  return row;
}
async function host(tx: Tx, hostId: string) {
  requireRecord(await tx.user.findFirst({ where: { id: hostId, active: true } }), 'Select an active CRM user as host');
}
type Changes = Partial<Pick<z.output<typeof details>, 'name' | 'description' | 'timezone' | 'hostId' | 'durationMinutes' | 'bufferMinutes' | 'visibility'>>;
async function edit(tx: Tx, calendarId: string, changes: Changes) {
  await get(tx, calendarId, true);
  check(Object.keys(changes).length > 0, 'Provide at least one change');
  if (changes.hostId) await host(tx, changes.hostId);
  return tx.bookingCalendar.update({ where: { id: calendarId, archivedAt: null }, data: changes });
}
export const calendarsModule: BusinessModule = {
  id: 'M20', key: 'calendars', name: 'Calendars', description: 'Configure local booking calendars and host settings.',
  actions: [
    action(1, 'create', 'Create calendar', 'Create a private booking calendar. Defaults to UTC, 30 minutes and no buffer.',
      z.strictObject({ name, description: description.optional(), timezone: timezone.optional(), hostId: name.optional(),
        durationMinutes: durationMinutes.optional(), bufferMinutes: bufferMinutes.optional() }), details,
      async (tx, data) => {
        if (data.hostId) await host(tx, data.hostId);
        return tx.bookingCalendar.create({ data });
      }),
    action(2, 'get', 'Get calendar settings', 'Read calendar configuration by ID, including archived settings.', id, details,
      (tx, input) => get(tx, input.calendarId)),
    action(3, 'list', 'List calendars', 'Search by name, host or visibility. By default return only active calendars.',
      z.strictObject({ ...page, query: name.optional(), hostId: name.optional(), visibility: visibility.optional(), includeArchived: z.boolean().default(false) }),
      z.object({ items: z.array(details), total: z.int() }), async (tx, { query, hostId, visibility, includeArchived, limit, offset }) => {
        const where = { name: { contains: query }, hostId, visibility, archivedAt: includeArchived ? undefined : null };
        return { total: await tx.bookingCalendar.count({ where }), items: await tx.bookingCalendar.findMany({ where,
          orderBy: [{ name: 'asc' }, { id: 'asc' }], skip: offset, take: limit }) };
      }),
    action(4, 'update', 'Update calendar details', 'Rename the calendar or edit its description.',
      id.extend({ name: name.optional(), description: description.optional() }), details,
      (tx, { calendarId, ...data }) => edit(tx, calendarId, data)),
    action(5, 'set_timezone', 'Set calendar timezone', 'Set the local timezone using an IANA identifier.',
      id.extend({ timezone }), details, (tx, { calendarId, timezone }) => edit(tx, calendarId, { timezone })),
    action(6, 'assign_host', 'Assign calendar host', 'Assign an active CRM user by hostId or clear it with null.',
      id.extend({ hostId: name.nullable() }), details, (tx, { calendarId, hostId }) => edit(tx, calendarId, { hostId })),
    action(7, 'set_duration', 'Set appointment duration', 'Set the default appointment length in minutes from 1 to 1440.',
      id.extend({ durationMinutes }), details, (tx, { calendarId, durationMinutes }) => edit(tx, calendarId, { durationMinutes })),
    action(8, 'set_buffer', 'Set booking buffer', 'Set the gap between appointments in minutes. Zero clears the gap.',
      id.extend({ bufferMinutes }), details, (tx, { calendarId, bufferMinutes }) => edit(tx, calendarId, { bufferMinutes })),
    action(9, 'set_visibility', 'Set calendar visibility', 'Configure private, team or public visibility for local simulation.',
      id.extend({ visibility }), details, (tx, { calendarId, visibility }) => edit(tx, calendarId, { visibility })),
    action(10, 'archive', 'Archive calendar', 'Retire this calendar after confirmation. Keep its settings for review.', id, details,
      async (tx, data) => {
        await get(tx, data.calendarId, true);
        return tx.bookingCalendar.update({ where: { id: data.calendarId, archivedAt: null }, data: { archivedAt: new Date(), visibility: 'private' } });
      }, async (tx, data) => {
        const row = await get(tx, data.calendarId, true);
        return reviewRecord(row, 'Archive calendar', 'Retire ' + row.name + ' and make it private?', 'Archive calendar', row.name + ' archived.');
      }),
  ],
};
