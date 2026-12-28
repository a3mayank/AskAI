import { z } from 'zod';
import type { BusinessModule } from '../../registry/action-registry.ts';
import { operations, check, name, page, requireRecord, reviewRecord, type Tx } from './operations.ts';

const action = operations('M23', 'booking_pages');
const id = z.strictObject({ pageId: name });
const slug = z.string().trim().toLowerCase().max(80).regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
const description = z.string().trim().max(2000);
const fields = z.array(z.strictObject({
  key: z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,49}$/).refine(value => !Object.hasOwn(Object.prototype, value)),
  label: name, type: z.enum(['text', 'email', 'phone', 'number', 'checkbox']), required: z.boolean().default(false),
})).max(20);
const message = z.string().trim().min(1).max(1000);
const redirectUrl = z.url({ protocol: /^https$/ }).max(1500).refine(value => {
  const url = new URL(value);
  return !url.username && !url.password && !!url.hostname;
}, 'Use an HTTPS link without credentials').nullable();
const detail = z.object({ id: name, name, slug, description, message, redirectUrl, intake: fields,
  calendarId: name.nullable(), publishedAt: z.string().nullable(), updatedAt: z.string() });

async function get(tx: Tx, pageId: string, edit = false) {
  const row = requireRecord(await tx.bookingPage.findUnique({ where: { id: pageId } }), 'Booking page not found');
  check(!edit || !row.publishedAt, 'Unpublish the page before editing it');
  return row;
}
type Changes = Partial<Pick<z.output<typeof detail>, 'name' | 'description' | 'intake' | 'message' | 'redirectUrl' | 'calendarId'>>;
async function edit(tx: Tx, pageId: string, data: Changes) {
  check(Object.keys(data).length > 0, 'Provide a change');
  await get(tx, pageId, true);
  if (data.calendarId) requireRecord(await tx.bookingCalendar.findFirst({ where: { id: data.calendarId, archivedAt: null } }), 'Active calendar not found');
  return tx.bookingPage.update({ where: { id: pageId, publishedAt: null }, data });
}
async function ready(tx: Tx, pageId: string) {
  const row = await get(tx, pageId, true);
  check(!!row.calendarId, 'Link a calendar first');
  const calendar = requireRecord(await tx.bookingCalendar.findFirst({ where: { id: row.calendarId, archivedAt: null, visibility: 'public' } }),
    'Link an active public calendar before publishing');
  check(!!calendar.hostId && !!await tx.user.findFirst({ where: { id: calendar.hostId, active: true } }), 'Assign an active calendar host first');
  return { row, calendar };
}

export const bookingPagesModule: BusinessModule = {
  id: 'M23', key: 'booking_pages', name: 'Booking Pages', description: 'Configure calendar-linked local booking pages, intake questions and confirmation content.',
  actions: [
    action(1, 'create', 'Create booking page', 'Create a draft at a unique lowercase URL slug. Supply the page name and optional introductory text.',
      z.strictObject({ name, slug, description: description.optional() }), detail, async (tx, input) => {
        check(!await tx.bookingPage.findUnique({ where: { slug: input.slug } }), 'Choose a different page slug');
        return tx.bookingPage.create({ data: { ...input, intake: [] } });
      }),
    action(2, 'get', 'Get booking page', 'Read a booking page configuration and publication state by page ID.',
      id, detail, (tx, input) => get(tx, input.pageId)),
    action(3, 'list', 'List booking pages', 'Find pages by name, slug, calendar or publication state.',
      z.strictObject({ ...page, query: name.optional(), calendarId: name.optional(), published: z.boolean().optional() }),
      z.object({ total: z.int(), items: z.array(detail) }), async (tx, { query, calendarId, published, limit, offset }) => {
        const where = { calendarId, publishedAt: published === undefined ? undefined : published ? { not: null } : null,
          OR: query ? [{ name: { contains: query } }, { slug: { contains: query } }] : undefined };
        return { total: await tx.bookingPage.count({ where }), items: await tx.bookingPage.findMany({
          where, orderBy: [{ updatedAt: 'desc' }, { id: 'asc' }], skip: offset, take: limit }) };
      }),
    action(4, 'update', 'Update booking page content', 'Edit the draft heading or description. The URL slug stays fixed.',
      id.extend({ name: name.optional(), description: description.optional() }), detail,
      (tx, { pageId, ...changes }) => edit(tx, pageId, changes)),
    action(5, 'link_calendar', 'Link calendar to booking page', 'Select the active calendar whose slots this draft will display.',
      id.extend({ calendarId: name }), detail, (tx, data) => edit(tx, data.pageId, { calendarId: data.calendarId })),
    action(6, 'set_intake', 'Set booking intake fields', 'Replace the ordered fields on a draft. Use distinct short keys and labels.',
      id.extend({ fields }), detail, (tx, data) => {
        check(new Set(data.fields.map(field => field.key)).size === data.fields.length, 'Choose distinct field keys');
        return edit(tx, data.pageId, { intake: data.fields });
      }),
    action(7, 'set_message', 'Set booking confirmation message', 'Customize the local booking success message.',
      id.extend({ message }), detail, (tx, data) => edit(tx, data.pageId, { message: data.message })),
    action(8, 'set_redirect', 'Set booking redirect URL', 'Save an HTTPS destination or use null to clear it. No external navigation is performed.',
      id.extend({ redirectUrl }), detail, (tx, data) => edit(tx, data.pageId, { redirectUrl: data.redirectUrl })),
    action(9, 'publish', 'Publish booking page', 'After approval expose the local booking preview for a public calendar with an active host.',
      id, detail, async (tx, data) => {
        await ready(tx, data.pageId);
        return tx.bookingPage.update({ where: { id: data.pageId, publishedAt: null }, data: { publishedAt: new Date() } });
      }, async (tx, data) => {
        const { row, calendar } = await ready(tx, data.pageId);
        const summary = [row.name, row.description, 'Calendar: ' + calendar.name, 'Fields: ' + JSON.stringify(row.intake),
          'Message: ' + row.message, 'Redirect: ' + (row.redirectUrl ?? 'None')].join('\n');
        const preview = reviewRecord(row, 'Publish booking page', summary, 'Publish', row.name + ' published.', [calendar.id]);
        return { ...preview, records: [...preview.records, { id: calendar.id, label: 'Calendar', name: calendar.name, updatedAt: calendar.updatedAt.toISOString() }] };
      }),
    action(10, 'unpublish', 'Unpublish booking page', 'Withdraw the local page immediately and retain the editable draft and existing appointments.',
      id, detail, async (tx, data) => {
        const row = await get(tx, data.pageId);
        check(!!row.publishedAt, 'Page is already a draft');
        return tx.bookingPage.update({ where: { id: row.id, publishedAt: { not: null } }, data: { publishedAt: null } });
      }),
  ],
};

