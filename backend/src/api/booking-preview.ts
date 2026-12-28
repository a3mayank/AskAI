import type { PrismaClient } from '../database/generated/client.ts';
import { companyTransaction } from '../modules/crm/companies/company.service.ts';
import { schedule } from '../modules/crm/availability.ts';

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

// A local visitor view. No contact data, mutation endpoints, scripts or external redirects.
export async function bookingPreview(db: PrismaClient, slug: string) {
  return companyTransaction(db, async tx => {
    const page = await tx.bookingPage.findFirst({ where: { slug, publishedAt: { not: null } } });
    if (!page?.calendarId) return null;
    const calendar = await tx.bookingCalendar.findFirst({ where: { id: page.calendarId, archivedAt: null, visibility: 'public' } });
    if (!calendar?.hostId || !await tx.user.findFirst({ where: { id: calendar.hostId, active: true } })) return null;
    const plan = await schedule(tx, calendar.id);
    const quarter = 15 * 60000;
    const from = Math.ceil(Date.now() / quarter) * quarter;
    const until = from + 7 * 86400000;
    const times: string[] = [];
    for (let time = from; time < until && times.length < 12; time += quarter) {
      const slot = plan.conflicts(time);
      if (slot.available && slot.endsAt.getTime() <= until) times.push(slot.startsAt.toLocaleString('en-GB', {
        timeZone: calendar.timezone, dateStyle: 'medium', timeStyle: 'short',
      }));
    }
    const intake = page.intake as { type: string; label: string; required: boolean }[];
    const fields = intake.map(field => '<p><label>' + escape(field.label) + (field.required ? ' *' : '') +
      ' <input disabled type="' + escape(field.type === 'phone' ? 'tel' : field.type) + '"></label></p>').join('');
    return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">' +
      '<title>' + escape(page.name) + '</title><body><main><small>Local booking preview · sample data only</small><h1>' +
      escape(page.name) + '</h1><p>' + escape(page.description) + '</p><h2>Next seven days</h2><p>' +
      calendar.durationMinutes + ' minutes · ' + escape(calendar.timezone) + '</p>' +
      (times.length ? '<ul>' + times.map(time => '<li>' + escape(time) + '</li>').join('') + '</ul>' : '<p>No available times</p>') +
      (fields ? '<h2>Booking questions</h2>' + fields : '') + '<h2>After booking</h2><p>' + escape(page.message) + '</p>' +
      (page.redirectUrl ? '<p>Destination: ' + escape(page.redirectUrl) + '</p>' : '') + '</main></body></html>';
  });
}
