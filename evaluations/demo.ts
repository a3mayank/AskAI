import { createActionRegistry } from '../backend/src/registry/index.ts';
import { rm } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { testDatabase } from '../backend/tests/helpers/database.ts';
import { createApp } from '../backend/src/app.ts';

const frontend = new URL('../frontend/', import.meta.url);
const { createServer } = await import(createRequire(new URL('package.json', frontend)).resolve('vite'));
const { directory, db } = await testDatabase();
const app = createApp({ db });
let server;
try {
  await db.contact.createMany({ data: [
    { firstName: 'Casey', lastName: 'Vale', email: 'casey@example.test' },
    { firstName: 'Jordan', lastName: 'Kim', email: 'one@example.test' },
    { firstName: 'Jordan', lastName: 'Kim', email: 'two@example.test' },
  ] });
  if (process.argv.includes('--scheduling')) {
    const registry = createActionRegistry();
    const run = (key: string, input: unknown) => registry.get(key).execute(input, { db });
    const { id: surveyId } = await run('surveys.create', { name: 'Customer experience', questions: [
      { key: 'used', type: 'yes_no', label: 'Used our service?' },
      { key: 'rating', type: 'rating', label: 'Rate your experience' },
    ] }) as { id: string };
    await run('surveys.set_branches', { surveyId, branches: [{ from: 'used', equals: false, to: null }] });
    await run('surveys.publish', { surveyId });
    const people = await db.contact.findMany({ orderBy: { email: 'asc' } });
    for (const [index, person] of people.entries()) {
      await run('surveys.submit', { surveyId, contactId: person.id, requestId: 'sample-' + index,
        answers: index ? { used: true, rating: index + 3 } : { used: false } });
    }
    const host = await db.user.create({ data: { name: 'Demo host', email: 'host@example.test' } });
    const { id: calendarId } = await run('calendars.create', {
      name: 'Discovery calls', timezone: 'Asia/Kolkata', durationMinutes: 45, bufferMinutes: 10, hostId: host.id,
    }) as { id: string };
    const weekly = Array.from({ length: 5 }, (_, i) => ({ weekday: i + 1, start: '09:00', end: '17:00' }));
    await run('availability.set_weekly', { calendarId, weekly });
    const from = new Date(Math.ceil((Date.now() + 3600000) / 900000) * 900000);
    const result = await run('availability.find_slots', { calendarId, from: from.toISOString(),
      until: new Date(from.getTime() + 7 * 86400000).toISOString(), limit: 1 }) as { items: { startsAt: string }[] };
    await run('appointments.create', { calendarId, title: 'Discovery call', startsAt: result.items[0]!.startsAt, contactIds: [people[0]!.id] });
  }
  if (process.argv.includes('--events')) {
    const registry = createActionRegistry();
    const run = (key: string, data: unknown) => registry.get(key).execute(data, { db });
    const people = await db.contact.findMany({ orderBy: { email: 'asc' } });
    const host = await db.user.create({ data: { name: 'Alex Demo', email: 'alex@example.test' } });
    const { id: calendarId } = await db.bookingCalendar.create({ data: {
      name: 'Workshop follow-up', timezone: 'Asia/Kolkata', hostId: host.id, visibility: 'public',
    } });
    const weekly = Array.from({ length: 5 }, (_, i) => ({ weekday: i + 1, start: '09:00', end: '17:00' }));
    await run('availability.set_weekly', { calendarId, weekly });
    const { id: pageId } = await run('booking_pages.create', {
      name: 'Meet the team', slug: 'meet-the-team', description: 'Choose a time for a product walkthrough.',
    }) as { id: string };
    await run('booking_pages.link_calendar', { pageId, calendarId });
    await run('booking_pages.set_intake', { pageId, fields: [{ key: 'email', label: 'Work email', type: 'email', required: true }] });
    const start = Math.ceil(Date.now() / 60000) * 60000 + 48 * 3600000;
    const { id: eventId } = await run('events.create', { name: 'Product workshop', capacity: 2, location: 'Studio A',
      startsAt: new Date(start).toISOString(), endsAt: new Date(start + 3600000).toISOString() }) as { id: string };
    for (const [index, person] of people.entries()) {
      await run(index < 2 ? 'events.register' : 'events.waitlist', { eventId, contactId: person.id });
    }
  }
  if (process.argv.includes('--commerce')) {
    const registry = createActionRegistry();
    // Approved synthetic fixtures only. Normal chat still requires a decision for each sensitive action.
    const run = (key: string, data: unknown) => registry.get(key).execute(data, { db, confirmed: true });
    const getId = async (key: string, data: unknown) => (await run(key, data) as { id: string }).id;
    const { id: contactId } = await db.contact.findFirstOrThrow({ orderBy: { email: 'asc' } });
    const productId = await getId('products.create', { name: 'Studio notebook', sku: 'NOTE', quantity: 18, description: 'A5 dotted journal' });
    const variantId = await getId('products.add_variant', { productId, name: 'Navy', sku: 'NOTE-NV', quantity: 8 });
    await run('prices.create', { productId, name: 'Retail', amountMinor: 1250, currency: 'USD' });
    await run('prices.create', { productId, name: 'Monthly club', amountMinor: 950, currency: 'USD', interval: 'month', trialDays: 7 });
    const quoteId = await getId('quotes.create', { contactId, currency: 'USD', name: 'Studio starter pack' });
    await run('quotes.add_line', { quoteId, productId, variantId, quantity: 4 });
    await run('quotes.apply_discount', { quoteId, discountBps: 1000 });
    await run('quotes.send', { quoteId });
    await run('quotes.accept', { quoteId });
    const invoiceId = await getId('quotes.convert', { quoteId });
    await run('invoices.set_due_date', { invoiceId, dueAt: new Date(Date.now() + 7 * 86400000).toISOString() });
    await run('invoices.issue', { invoiceId });
    const requestId = await getId('payments.create_request', { invoiceId, amountMinor: 1500 });
    await run('payments.record', { requestId, reference: 'demo-declined', status: 'failed', failureReason: 'Simulated decline', amountMinor: 1500 });
    const paymentId = await getId('payments.record', { requestId, reference: 'demo-retry', status: 'succeeded', amountMinor: 1500 });
    await run('payments.allocate', { paymentId, invoiceId, amountMinor: 1500 });
    await run('payments.receipt', { paymentId });
    await run('payments.create_request', { invoiceId });
  }
  if (process.argv.includes('--publishing')) {
    // Only this synthetic fixture grants pre-approval, against a new private demo database.
    const registry = createActionRegistry();
    const run = (action: string, data: unknown) => registry.get(action).execute(data, { db, confirmed: true });
    const id = async (action: string, data: unknown) => (await run(action, data) as { id: string }).id;
    const { id: contactId } = await db.contact.findFirstOrThrow({ orderBy: { email: 'asc' } });
    const { id: authorId } = await db.user.create({ data: { name: 'Sample editor', email: 'editor@example.test' } });
    const productId = await id('products.create', { name: 'Sketch kit', quantity: 10, sku: 'SKETCH' });
    await run('prices.create', { productId, name: 'Kit retail', amountMinor: 2500, currency: 'USD' });
    const priceId = await id('prices.create', { productId, name: 'Studio access', interval: 'month', currency: 'USD', amountMinor: 1200 });
    await run('subscriptions.create', { contactId, priceId, quantity: 2 });
    await run('coupons.create', { code: 'STUDIO10', discountBps: 1000, maxUses: 5 });
    await run('tax_rules.create', { name: 'Sample levy', rateBps: 1000, region: 'CA' });
    const orderId = await id('orders.create', { contactId, currency: 'USD', name: 'First studio order' });
    await run('orders.add_line', { orderId, productId, quantity: 2 });
    await run('orders.set_address', { orderId, address: { line1: '1 Example St', city: 'Demo', region: 'CA', postalCode: '90210', country: 'US' } });
    await run('orders.apply_coupon', { orderId, code: 'STUDIO10' });
    await run('orders.submit', { orderId });
    const invoiceId = await id('invoices.create', { name: 'Sample deposit', contactId, currency: 'USD' });
    await run('invoices.add_line', { invoiceId, productId, quantity: 1 });
    await run('invoices.set_due_date', { invoiceId, dueAt: new Date(Date.now() + 604800000).toISOString() });
    await run('invoices.issue', { invoiceId });
    const requestId = await id('payments.create_request', { invoiceId });
    const paymentId = await id('payments.record', { requestId, reference: 'demo-credit', amountMinor: 2500, status: 'succeeded' });
    await run('refunds.create', { paymentId, reason: 'Duplicate deposit', amountMinor: 500 });
    const assetId = await id('media_assets.upload', { name: 'guide.txt', mime: 'text/plain', base64: Buffer.from('Synthetic sample guide').toString('base64') });
    const websiteId = await id('websites.create', { name: 'Studio journal', slug: 'studio' });
    await run('websites.add_page', { websiteId, page: { name: 'Welcome', body: 'Meet the artists.', assetId } });
    await run('websites.publish', { websiteId });
    const postId = await id('blogs.create', { name: 'Inside the studio', slug: 'inside', body: 'A quick look at our new space.' });
    await run('blogs.assign_author', { postId, authorId });
    await run('blogs.publish', { postId });
    const funnelId = await id('funnels.create', { name: 'Studio tour', slug: 'tour' });
    for (const item of [{ name: 'Explore', slug: 'explore', body: 'See how the studio works.' },
      { name: 'Finish', slug: 'finish', body: 'Thank you for taking the tour.' }]) {
      const landingPageId = await id('landing_pages.create', item);
      await run('landing_pages.publish', { landingPageId });
      await run('funnels.add_step', { funnelId, landingPageId, name: item.name });
    }
    const record = await run('funnels.get', { funnelId }) as { draft: { steps: { id: string }[] } };
    await run('funnels.set_goal', { funnelId, stepId: record.draft.steps[1]!.id });
    await run('funnels.publish', { funnelId });
  }
  process.env.BACKEND_URL = await app.listen({ host: '127.0.0.1', port: 0 });
  server = await createServer({ root: fileURLToPath(frontend), server: { port: 5198, strictPort: true } });
  await server.listen();
  server.printUrls();
  await new Promise<void>(resolve => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });
} finally {
  await server?.close();
  await app.close();
  await rm(directory, { recursive: true, force: true });
}
